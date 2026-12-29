# Phase 4C: rush hour in every direction, playback speed, signal timing

| You reported | Cause | Change |
|---|---|---|
| Rush hour only eastbound | The backend only accepted `EB` | All four directions. The button follows the camera direction |
| Lights turn all red, then green | Intended: 3 s yellow, then 2 s all red, so crossing traffic can clear. Junctions decide on the same 5 s beat, so several change together | **Not changed.** Shortening it would change the simulation and your benchmarks |
| Switching feels delayed and slow | Lights were drawn one tick ahead of the cars. The simulation also releases one car every 2 s per queue | Lights are now drawn in step with the cars, plus 1x / 2x / 4x speed |

The tuned fixed-timer rush plan exists for **eastbound only**. For rush hour in other directions the fixed
timer keeps its normal plan, so do not quote those comparisons as results. The panel says so while it runs.
Speed changes only how fast ticks are played, so results are the same at any speed.

## Part A: your steps

1. Commit Phase 4B step 4, which is not on GitHub yet:
```powershell
git add frontend
git commit -m "feat: add side panel with grid map, camera and chaos controls"
git push
```
2. Move `Current plan\PHASE_4B.md` to `docs\`, save this file as `Current plan\PHASE_4C.md`, then:
```powershell
git add "Current plan" docs
git commit -m "docs: start phase 4c"
git push
```
3. New opencode session in Plan mode with the prompt from Part C.

## Part B: implementation

### Step 1: backend

**`backend/app/simulation/spawner.py`** (create or replace the whole file with this)

```python
import random


_LEFT = {"E": "N", "N": "W", "W": "S", "S": "E"}
_RIGHT = {"E": "S", "S": "W", "W": "N", "N": "E"}
_DELTA = {"N": (-1, 0), "E": (0, 1), "S": (1, 0), "W": (0, -1)}
_ENTRIES = (
    ("W1", 0, 0, "E"),
    ("W2", 1, 0, "E"),
    ("W3", 2, 0, "E"),
    ("E1", 0, 2, "W"),
    ("E2", 1, 2, "W"),
    ("E3", 2, 2, "W"),
    ("N1", 0, 0, "S"),
    ("N2", 0, 1, "S"),
    ("N3", 0, 2, "S"),
    ("S1", 2, 0, "N"),
    ("S2", 2, 1, "N"),
    ("S3", 2, 2, "N"),
)


class Spawner:
    def __init__(self, cfg, seed, rush=None, rush_side="W"):
        self.rush = rush
        self.rush_side = rush_side
        self.cfg = cfg
        self.rng = random.Random(seed)
        self.next_id = 1

    def _draw_route(self, entry, row, col, heading):
        while True:
            visited: set[str] = set()
            route: list[str] = []
            upstream = entry
            r, c, h = row, col, heading

            while True:
                junction_id = f"J{r * self.cfg.cols + c + 1}"
                visited.add(junction_id)

                u = self.rng.random()
                if u < self.cfg.p_through:
                    turn = "through"
                elif u < self.cfg.p_through + self.cfg.p_left:
                    turn = "left"
                else:
                    turn = "right"

                if turn == "through":
                    new_heading = h
                elif turn == "left":
                    new_heading = _LEFT[h]
                else:
                    new_heading = _RIGHT[h]

                kind = "R" if turn == "right" else "TL"
                route.append(f"{upstream}_{junction_id}_{kind}")

                dr, dc = _DELTA[new_heading]
                nr, nc = r + dr, c + dc
                if not (0 <= nr < self.cfg.rows and 0 <= nc < self.cfg.cols):
                    return tuple(route)

                next_junction_id = f"J{nr * self.cfg.cols + nc + 1}"
                if next_junction_id in visited:
                    break

                upstream = junction_id
                r, c, h = nr, nc, new_heading

    def step(self, t):
        arrivals: list[tuple[int, tuple[str, ...]]] = []

        for entry, row, col, heading in _ENTRIES:
            u = self.rng.random()
            rate = self.cfg.arrival_rate
            if self.rush and entry.startswith(self.rush_side) and self.rush[0] <= t < self.rush[1]:
                rate = self.cfg.rush_rate
            if u < rate:
                route = self._draw_route(entry, row, col, heading)
                arrivals.append((self.next_id, route))
                self.next_id += 1

        return arrivals
```

**`backend/app/simulation/live.py`** (create or replace the whole file with this)

```python
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.plans import fixed_config
from app.simulation.spawner import Spawner

WORLDS = ("adaptive", "fixed")
VEHICLE_SPACING_M = 7
# Direction of travel -> side of the junction the traffic arrives from.
SIDE_OF_DIRECTION = {"EB": "W", "WB": "E", "NB": "S", "SB": "N"}
OPPOSITE_BOUNDARY = {"W": "E", "E": "W", "N": "S", "S": "N"}


class LiveSimulation:
    """Runs both worlds side by side and accepts live commands. No I/O."""

    def __init__(self, cfg, seed):
        self.cfg = cfg
        self.reset(seed)

    def reset(self, seed):
        self.seed = seed
        self.tick = 0
        self.spawner = Spawner(self.cfg, seed)
        self.worlds = {
            "adaptive": World(self.cfg, MaxPressure(self.cfg)),
            "fixed": World(self.cfg, FixedTimer(fixed_config(self.cfg, "normal"))),
        }
        self.plan = "normal"
        self.rush_until = 0
        self.rush_direction = "EB"
        self.block = None
        self._seen_events = {name: 0 for name in WORLDS}
        self.new_events = []

    def _use_plan(self, name):
        if name != self.plan:
            self.plan = name
            self.worlds["fixed"].controller = FixedTimer(fixed_config(self.cfg, name))

    def step(self):
        # The fixed timer's rush plan was tuned for eastbound traffic only.
        eastbound_rush = self.tick < self.rush_until and self.rush_direction == "EB"
        self._use_plan("rush" if eastbound_rush else "normal")
        arrivals = self.spawner.step(self.tick)
        for name, world in self.worlds.items():
            world.step(self.tick, arrivals)
            for event in world.events[self._seen_events[name]:]:
                self.new_events.append((self.tick, event["type"], {"world": name, "lanes": event["lanes"]}))
            self._seen_events[name] = len(world.events)
        self.tick += 1

    def _record(self, kind, payload):
        self.new_events.append((self.tick, kind, payload))

    def rush_hour(self, duration_s, direction="EB"):
        self.rush_until = self.tick + duration_s
        self.rush_direction = direction
        self.spawner.rush = (self.tick, self.rush_until)
        self.spawner.rush_side = SIDE_OF_DIRECTION[direction]
        self._record("RUSH_HOUR", {"direction": direction, "duration_s": duration_s})

    def block_junction(self, junction_id, direction, duration_s):
        if junction_id not in self.worlds["adaptive"].network.junctions:
            raise ValueError(f"unknown junction {junction_id}")
        side = SIDE_OF_DIRECTION[direction]
        until = self.tick + duration_s
        for world in self.worlds.values():
            world.block_junction(junction_id, side, until)
        self.block = (junction_id, direction, until)
        self._record("BLOCK", {"junction_id": junction_id, "direction": direction, "duration_s": duration_s})

    def straight_route(self, entry, exit_):
        """Lane ids for a straight drive across the grid, e.g. W2 -> E2."""
        side, number = entry[:1], entry[1:]
        lanes = self.worlds["adaptive"].network.lanes
        first = [i for i in lanes if i.startswith(f"{entry}_") and i.endswith("_TL")]
        if not first or exit_ != f"{OPPOSITE_BOUNDARY.get(side)}{number}":
            raise ValueError("ambulance must go straight across, e.g. W2 -> E2 or N1 -> S1")
        route = [first[0]]
        while True:
            lane = lanes[route[-1]]
            onward = [i for i, other in lanes.items()
                      if i.startswith(f"{lane.junction_id}_") and other.side == lane.side and other.kind == "TL"]
            if not onward:
                return tuple(route)
            route.append(onward[0])

    def ambulance(self, entry, exit_):
        route = self.straight_route(entry, exit_)
        for world in self.worlds.values():
            world.add_ambulance(self.tick, route)
        self._record("AMBULANCE", {"entry": entry, "exit": exit_})

    def drain_events(self):
        events, self.new_events = self.new_events, []
        return events

    def metrics(self):
        result = {}
        for name, world in self.worlds.items():
            summary = world.summary()
            result[name] = {
                "mean_delay_s": summary["mean_delay_s"],
                "throughput": summary["finished"],
                "generated": summary["generated"],
                "backlog": summary["backlog"],
                "gridlock_count": summary["gridlock_count"],
            }
        return result

    def queue_totals(self, name):
        world = self.worlds[name]
        return sum(len(lane.queue) for lane in world.network.lanes.values())

    def snapshot(self, name):
        world = self.worlds[name]
        junctions = []
        for junction_id, signal in world.signals.items():
            reasons = getattr(world.controller, "reasons", None)
            junctions.append({
                "id": junction_id,
                "phase": signal.phase,
                "signal": signal.state,
                "elapsed_s": max(signal.elapsed, 0),
                "reason": reasons.get(junction_id, "") if reasons is not None else "SCHEDULE",
            })
        lanes, vehicles = [], []
        for lane_id, lane in world.network.lanes.items():
            lanes.append({
                "id": lane_id,
                "queue": len(lane.queue),
                "occupancy": round(lane.occupancy_count / lane.capacity, 2),
                "backlog": len(lane.backlog),
                "blocked": lane.blocked,
            })
            for index, vehicle in enumerate(lane.queue):
                vehicles.append(self._vehicle(vehicle, lane, lane.length_m - index * VEHICLE_SPACING_M, "queued"))
            tail = lane.length_m - len(lane.queue) * VEHICLE_SPACING_M
            for vehicle in lane.moving:
                position = min(vehicle.ticks_on_lane * self.cfg.speed_mps, tail)
                vehicles.append(self._vehicle(vehicle, lane, position, "moving"))
        return {
            "tick": self.tick,
            "world": name,
            "junctions": junctions,
            "lanes": lanes,
            "vehicles": vehicles,
            "metrics": self.metrics(),
            "events": {
                "rush_hour_s_left": max(self.rush_until - self.tick, 0),
                "rush_hour_direction": self.rush_direction,
                "block": None if self.block is None or self.block[2] <= self.tick else {
                    "junction_id": self.block[0], "direction": self.block[1], "s_left": self.block[2] - self.tick},
            },
        }

    def _vehicle(self, vehicle, lane, position, state):
        following = vehicle.route_index + 1
        return {
            "id": vehicle.id,
            "type": vehicle.type,
            "lane": lane.id,
            "next": vehicle.route[following] if following < len(vehicle.route) else None,
            "pos_m": max(position, 0),
            "state": state,
        }

    def network(self):
        net = self.worlds["adaptive"].network
        return {
            "junctions": [{"id": j.id, "row": j.row, "col": j.col} for j in net.junctions.values()],
            "lanes": [{
                "id": lane.id,
                "from": lane.id.split("_")[0],
                "to": lane.junction_id,
                "side": lane.side,
                "kind": lane.kind,
                "length_m": lane.length_m,
                "capacity": lane.capacity,
            } for lane in net.lanes.values()],
        }
```

**`backend/app/schemas/messages.py`** (create or replace the whole file with this)

```python
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Reset(Command):
    seed: int = 42


class RushHour(Command):
    direction: Literal["EB", "WB", "NB", "SB"] = "EB"
    duration_s: int = Field(600, ge=30, le=3600)


class BlockJunction(Command):
    junction_id: str = "J5"
    direction: Literal["EB", "WB", "NB", "SB"] = "EB"
    duration_s: int = Field(120, ge=10, le=600)


class Speed(Command):
    speed: Literal[1, 2, 4] = 1


class Ambulance(Command):
    entry: str = "W2"
    exit: str = "E2"
```

**`backend/app/api/routes.py`** (create or replace the whole file with this)

```python
import uuid

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from app.db.models import Event, TickMetric
from app.schemas.messages import Ambulance, BlockJunction, Reset, RushHour, Speed

# Every handler is "async def" on purpose: it then runs on the event loop, between ticks,
# and never at the same time as a simulation step.
router = APIRouter()


def _service(request: Request):
    return request.app.state.service


def _command(request, name, *args):
    service = _service(request)
    try:
        service.command(name, *args)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return service.status()


@router.get("/health")
async def health(request: Request):
    service = _service(request)
    return {"status": "ok", "running": service.running, "database": service.writer.healthy}


@router.post("/api/sim/start", status_code=202)
async def start(request: Request):
    service = _service(request)
    service.running = True
    service.publish()
    return service.status()


@router.post("/api/sim/pause", status_code=202)
async def pause(request: Request):
    service = _service(request)
    service.running = False
    service.publish()
    return service.status()


@router.post("/api/sim/reset", status_code=202)
async def reset(request: Request, body: Reset):
    service = _service(request)
    service.reset(body.seed)
    return service.status()


@router.post("/api/sim/speed", status_code=202)
async def speed(request: Request, body: Speed):
    service = _service(request)
    service.speed = body.speed
    service.publish()
    return service.status()


@router.post("/api/chaos/rush-hour", status_code=202)
async def rush_hour(request: Request, body: RushHour):
    return _command(request, "rush_hour", body.duration_s, body.direction)


@router.post("/api/chaos/block-junction", status_code=202)
async def block_junction(request: Request, body: BlockJunction):
    return _command(request, "block_junction", body.junction_id, body.direction, body.duration_s)


@router.post("/api/chaos/ambulance", status_code=202)
async def ambulance(request: Request, body: Ambulance):
    return _command(request, "ambulance", body.entry, body.exit)


@router.get("/api/network")
async def network(request: Request):
    return _service(request).sim.network()


@router.get("/api/metrics/history")
async def history(request: Request, run_id: uuid.UUID | None = None, from_tick: int = 0):
    service = _service(request)
    run_id = run_id or service.run_id
    try:
        async with service.writer.sessions() as session:
            metrics = (await session.scalars(
                select(TickMetric)
                .where(TickMetric.run_id == run_id, TickMetric.tick >= from_tick)
                .order_by(TickMetric.tick, TickMetric.mode).limit(5000))).all()
            events = (await session.scalars(
                select(Event).where(Event.run_id == run_id, Event.tick >= from_tick)
                .order_by(Event.tick).limit(1000))).all()
    except Exception as error:
        raise HTTPException(status_code=503, detail="database unavailable") from error
    return {
        "run_id": str(run_id),
        "metrics": [{"tick": m.tick, "mode": m.mode, "total_queue": m.total_queue,
                     "finished": m.finished, "mean_delay_s": m.mean_delay_s} for m in metrics],
        "events": [{"tick": e.tick, "type": e.type, "payload": e.payload} for e in events],
    }
```

**`backend/app/api/service.py`** (create or replace the whole file with this)

```python
import asyncio
import contextlib
import dataclasses
import logging
import uuid

from app.core.config import Config
from app.db.models import Event, SimulationRun, TickMetric
from app.simulation.live import WORLDS, LiveSimulation

logger = logging.getLogger(__name__)


class SimulationService:
    """Owns the simulation. Everything runs on one event loop, so no locks are needed."""

    def __init__(self, settings, writer):
        self.settings = settings
        self.writer = writer
        self.cfg = Config()
        self.sim = LiveSimulation(self.cfg, settings.seed)
        self.running = False
        self.speed = settings.sim_speed
        self.clients = {name: set() for name in WORLDS}
        self.tasks = []
        self._new_run()

    def _new_run(self):
        self.run_id = uuid.uuid4()
        self.writer.add_run(SimulationRun(id=self.run_id, seed=self.sim.seed, config=dataclasses.asdict(self.cfg)))

    def start_background(self):
        self.tasks = [asyncio.create_task(self._tick_loop()), asyncio.create_task(self._flush_loop())]

    async def stop_background(self):
        for task in self.tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await self.writer.flush()

    async def _tick_loop(self):
        while True:
            await asyncio.sleep(1.0 / self.speed)
            if self.running:
                try:
                    self.tick()
                except Exception:
                    logger.exception("simulation tick failed; pausing")
                    self.running = False

    async def _flush_loop(self):
        while True:
            await self.writer.flush()
            await asyncio.sleep(self.settings.flush_every_s)

    def tick(self):
        self.sim.step()
        self._collect_events()
        if self.sim.tick % self.settings.metrics_every_ticks == 0:
            metrics = self.sim.metrics()
            for mode in WORLDS:
                self.writer.add(TickMetric(
                    run_id=self.run_id, tick=self.sim.tick, mode=mode,
                    total_queue=self.sim.queue_totals(mode),
                    finished=metrics[mode]["throughput"],
                    mean_delay_s=metrics[mode]["mean_delay_s"],
                ))
        self.publish()

    def _collect_events(self):
        for tick, kind, payload in self.sim.drain_events():
            self.writer.add(Event(run_id=self.run_id, tick=tick, type=kind, payload=payload))

    def command(self, name, *args):
        getattr(self.sim, name)(*args)
        self._collect_events()

    def reset(self, seed):
        self.sim.reset(seed)
        self._new_run()
        self.publish()

    def status(self):
        return {"run_id": str(self.run_id), "tick": self.sim.tick, "seed": self.sim.seed, "running": self.running}

    def message(self, world):
        return {**self.sim.snapshot(world), "run_id": str(self.run_id),
                "running": self.running, "speed": self.speed}

    def publish(self):
        for world, queues in self.clients.items():
            if not queues:
                continue
            message = self.message(world)
            for queue in queues:
                if queue.full():  # slow client: drop the old snapshot
                    queue.get_nowait()
                queue.put_nowait(message)
```

**`backend/tests/test_controls.py`** (create or replace the whole file with this)

```python
import pytest
from fastapi.testclient import TestClient

from app.core.config import Config
from app.core.settings import Settings
from app.main import create_app
from app.simulation.live import LiveSimulation


@pytest.mark.parametrize("direction, side", [("EB", "W"), ("WB", "E"), ("NB", "S"), ("SB", "N")])
def test_rush_hour_loads_the_chosen_side(direction, side):
    sim = LiveSimulation(Config(), 42)
    sim.rush_hour(600, direction)
    counts = {s: 0 for s in "NESW"}
    for tick in range(600):
        for _, route in sim.spawner.step(tick):
            counts[route[0][0]] += 1
    assert max(counts, key=counts.get) == side


@pytest.mark.parametrize("direction, plan", [("EB", "rush"), ("WB", "normal"), ("NB", "normal")])
def test_fixed_timer_uses_its_rush_plan_only_eastbound(direction, plan):
    sim = LiveSimulation(Config(), 42)
    sim.rush_hour(30, direction)
    sim.step()
    assert sim.plan == plan


def test_speed_can_be_changed_and_is_validated(tmp_path):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    with TestClient(create_app(Settings(database_url=url, sim_speed=1.0))) as client:
        with client.websocket_connect("/ws/simulation") as socket:
            assert socket.receive_json()["speed"] == 1.0
            assert client.post("/api/sim/speed", json={"speed": 4}).status_code == 202
            assert socket.receive_json()["speed"] == 4
        assert client.post("/api/sim/speed", json={"speed": 100}).status_code == 422
```

From `backend/`:
```powershell
..\venv\Scripts\python.exe -m pytest -q
```
Expected: `57 passed` (one Starlette deprecation warning is normal).

```powershell
git add backend/app backend/tests/test_controls.py
git commit -m "feat: add rush hour in any direction and playback speed"
git push
```

### Step 2: frontend

**`frontend/src/types/simulation.ts`** (create or replace the whole file with this)

```ts
export type WorldName = "adaptive" | "fixed";
export type Side = "N" | "E" | "S" | "W";
export type LaneKind = "TL" | "R";
export type Phase = "EW_TL" | "EW_R" | "NS_TL" | "NS_R";
export type SignalState = "GREEN" | "YELLOW" | "ALL_RED";

export interface NetworkJunction {
  id: string;
  row: number;
  col: number;
}

export interface NetworkLane {
  id: string;
  from: string;
  to: string;
  side: Side;
  kind: LaneKind;
  length_m: number;
  capacity: number;
}

export interface Network {
  junctions: NetworkJunction[];
  lanes: NetworkLane[];
}

export interface JunctionState {
  id: string;
  phase: Phase;
  signal: SignalState;
  elapsed_s: number;
  reason: string;
}

export interface LaneState {
  id: string;
  queue: number;
  occupancy: number;
  backlog: number;
  blocked: boolean;
}

export interface VehicleState {
  id: number;
  type: "car" | "ambulance";
  lane: string;
  next: string | null;
  pos_m: number;
  state: "moving" | "queued";
}

export interface WorldMetrics {
  mean_delay_s: number;
  throughput: number;
  generated: number;
  backlog: number;
  gridlock_count: number;
}

export interface Snapshot {
  tick: number;
  run_id: string;
  running: boolean;
  speed: number;
  world: WorldName;
  junctions: JunctionState[];
  lanes: LaneState[];
  vehicles: VehicleState[];
  metrics: Record<WorldName, WorldMetrics>;
  events: {
    rush_hour_s_left: number;
    rush_hour_direction: "EB" | "WB" | "NB" | "SB";
    block: { junction_id: string; direction: "EB" | "WB" | "NB" | "SB"; s_left: number } | null;
  };
}
```

**`frontend/src/store/simStore.ts`** (create or replace the whole file with this)

```ts
import { useSyncExternalStore } from "react";
import type { JunctionState, Snapshot } from "../types/simulation";

export interface Frames {
  previous: Snapshot | null;
  current: Snapshot | null;
  receivedAt: number;
  intervalMs: number;
}

/** The 3D scene reads this every frame without re-rendering React. */
export const frames: Frames = { previous: null, current: null, receivedAt: 0, intervalMs: 1000 };

let latest: Snapshot | null = null;
const listeners = new Set<() => void>();

export function pushSnapshot(snapshot: Snapshot, now: number): void {
  const current = frames.current;
  const sameStream =
    current !== null && current.run_id === snapshot.run_id && current.world === snapshot.world;

  // A new playback speed changes the gap between ticks at once.
  if (current?.speed !== snapshot.speed) frames.intervalMs = 1000 / snapshot.speed;

  if (!sameStream || snapshot.tick < current.tick) {
    frames.previous = null;
    frames.receivedAt = now;
  } else if (snapshot.tick > current.tick) {
    frames.previous = current;
    const gap = (now - frames.receivedAt) / (snapshot.tick - current.tick);
    // Ignore long gaps (pause, hidden tab); smooth the rest.
    if (gap < 3000) frames.intervalMs = 0.8 * frames.intervalMs + 0.2 * gap;
    frames.receivedAt = now;
  }
  frames.current = snapshot;
  latest = snapshot;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Latest snapshot, for React components that change once per tick. */
export function useSnapshot(): Snapshot | null {
  return useSyncExternalStore(subscribe, () => latest);
}

/**
 * Signal states one tick behind, matching the vehicles, which are drawn moving from the
 * previous tick to the current one. So cars start to move as the light turns green.
 */
export function useSignals(): JunctionState[] | undefined {
  return useSyncExternalStore(subscribe, () => (frames.previous ?? frames.current)?.junctions);
}
```

**`frontend/src/components/scene/Gantries.tsx`** (create or replace the whole file with this)

```tsx
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  Color,
  InstancedMesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
} from "three";
import { useSignals } from "../../store/simStore";
import type { JunctionState, Side } from "../../types/simulation";
import {
  HEADING,
  JUNCTION_HALF,
  MEDIAN_HALF,
  ROAD_HALF,
  angleOf,
  junctionCentre,
  laneCentre,
  offsetPoint,
} from "../../utils/coordinates";
import { glowTexture, textTexture } from "../../utils/textures";
import Instances, { UNIT_BOX, UNIT_FLAT, type Item } from "./Instances";

const COLORS = { RED: "#ff2b2b", YELLOW: "#ffb300", GREEN: "#1fff7a", OFF: "#231f2b" };
const NAMES = ["NORTH WEST", "NORTH", "NORTH EAST", "WEST", "HSR CORRIDOR", "EAST", "SOUTH WEST", "SOUTH", "SOUTH EAST"];
const HEIGHT = 10;
const OPPOSITE: Record<Side, Side> = { N: "S", S: "N", E: "W", W: "E" };

interface Approach {
  junction: string;
  index: number;
  side: Side;
  axis: "EW" | "NS";
}

const APPROACHES: Approach[] = [0, 1, 2].flatMap((row) =>
  [0, 1, 2].flatMap((col) =>
    (["N", "E", "S", "W"] as Side[]).map((side) => ({
      junction: `J${row * 3 + col + 1}`,
      index: row * 3 + col,
      side,
      axis: side === "E" || side === "W" ? ("EW" as const) : ("NS" as const),
    })),
  ),
);

/** The gantry an approach obeys stands on the far side of the junction, facing its drivers. */
function frame(a: Approach) {
  const centre = junctionCentre(Math.floor(a.index / 3), a.index % 3);
  const heading = HEADING[a.side];
  const at = (lateral: number, along = JUNCTION_HALF + 3) => offsetPoint(centre, heading, along, lateral);
  return { at, heading, r: angleOf(heading.x, heading.z) };
}

/**
 * The gantry of the opposite approach stands right in front of the camera with its back to
 * it, so it is left out at the watched junction.
 */
const hides = (a: Approach, focus: number, side: Side) => a.index === focus && a.side === OPPOSITE[side];

function structure(focus: number, side: Side) {
  const steel: Item[] = [];
  const housings: Item[] = [];
  const boards: Item[][] = NAMES.map(() => []);
  for (const a of APPROACHES) {
    if (hides(a, focus, side)) continue;
    const { at, r } = frame(a);
    const middle = (MEDIAN_HALF + ROAD_HALF) / 2;
    for (const post of [0, ROAD_HALF + 1.2]) steel.push({ ...at(post), y: (HEIGHT + 3) / 2, sx: 0.7, sy: HEIGHT + 3, sz: 0.7 });
    for (const y of [HEIGHT + 1.4, HEIGHT + 3]) steel.push({ ...at(middle), y, r, sx: 0.45, sy: 0.45, sz: ROAD_HALF + 1.2 });
    for (let lateral = 2; lateral < ROAD_HALF; lateral += 2.6) {
      steel.push({ ...at(lateral), y: HEIGHT + 2.2, r, sx: 0.25, sy: 1.6, sz: 0.25 });
    }
    housings.push({ ...at(laneCentre(0)), y: HEIGHT, r, sx: 0.9, sy: 2, sz: 4.4 });
    housings.push({ ...at((laneCentre(1) + laneCentre(2)) / 2), y: HEIGHT, r, sx: 0.9, sy: 2.4, sz: 6.4 });
    // board faces the driver, against the direction of travel
    boards[a.index].push({ ...at(middle + 1, JUNCTION_HALF + 2.5), y: HEIGHT + 4.4, r: r - Math.PI / 2 });
  }
  return { steel, housings, boards };
}

export default function Gantries({ focus, side }: { focus: number; side: Side }) {
  const signals = useSignals();
  const lenses = useRef<InstancedMesh>(null);
  const halos = useRef<InstancedMesh>(null);
  const pools = useRef<InstancedMesh>(null);
  const lights = useRef<(PointLight | null)[]>([]);
  const items = useMemo(() => structure(focus, side), [focus, side]);
  const assets = useMemo(() => {
    const glow = glowTexture();
    const additive = { map: glow, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false };
    return {
      lens: new SphereGeometry(0.95, 12, 10),
      halo: new PlaneGeometry(5.4, 5.4),
      board: new PlaneGeometry(12, 3),
      steel: new MeshLambertMaterial({ color: "#a9afc4", emissive: "#20222e" }),
      housing: new MeshLambertMaterial({ color: "#15131c" }),
      lit: new MeshBasicMaterial({ toneMapped: false }),
      halos: new MeshBasicMaterial({ ...additive, opacity: 0.7 }),
      pools: new MeshBasicMaterial({ ...additive, opacity: 0.3 }),
      boards: NAMES.map(
        (name, i) => new MeshBasicMaterial({ map: textTexture(`J${i + 1} — ${name}`, "#0e6b4a", "#eafff4") }),
      ),
    };
  }, []);

  // lens order per approach: right-turn (red, amber, green-arrow), then through (red, amber, green)
  useLayoutEffect(() => {
    const object = new Object3D();
    APPROACHES.forEach((a, i) => {
      const { at, r, heading } = frame(a);
      const heads = [
        { middle: laneCentre(0), step: 1.35, scale: 0.75 },
        { middle: (laneCentre(1) + laneCentre(2)) / 2, step: 2, scale: 1 },
      ];
      heads.forEach((head, h) => {
        [1, 0, -1].forEach((slot, lamp) => {
          const index = i * 6 + h * 3 + lamp;
          // red sits on the driver's right, nearest the median
          const lateral = head.middle - slot * head.step;
          const p = at(lateral, JUNCTION_HALF + 2.5);
          object.position.set(p.x, HEIGHT, p.z);
          object.rotation.set(0, 0, 0);
          const scale = hides(a, focus, side) ? 0 : head.scale;
          object.scale.setScalar(scale);
          object.updateMatrix();
          lenses.current!.setMatrixAt(index, object.matrix);
          object.position.set(p.x - heading.x * 0.9, HEIGHT, p.z - heading.z * 0.9);
          object.rotation.set(0, r - Math.PI / 2, 0);
          object.updateMatrix();
          halos.current!.setMatrixAt(index, object.matrix);
        });
        const stop = offsetPoint(
          junctionCentre(Math.floor(a.index / 3), a.index % 3), heading, -JUNCTION_HALF, head.middle,
        );
        object.position.set(stop.x, 0.12, stop.z);
        object.rotation.set(0, r, 0);
        object.scale.set(14, 1, h === 0 ? 5 : 9);
        object.updateMatrix();
        pools.current!.setMatrixAt(i * 2 + h, object.matrix);
      });
    });
    [lenses, halos, pools].forEach((mesh) => (mesh.current!.instanceMatrix.needsUpdate = true));
  }, [focus, side]);

  useLayoutEffect(() => {
    const states = new Map<string, JunctionState>(signals?.map((j) => [j.id, j]));
    const color = new Color();
    APPROACHES.forEach((a, i) => {
      const state = states.get(a.junction);
      (["R", "TL"] as const).forEach((kind, h) => {
        const signal = state?.phase === `${a.axis}_${kind}` ? state.signal : "ALL_RED";
        const active = signal === "GREEN" ? 2 : signal === "YELLOW" ? 1 : 0;
        const value = [COLORS.RED, COLORS.YELLOW, COLORS.GREEN][active];
        for (let lamp = 0; lamp < 3; lamp++) {
          const index = i * 6 + h * 3 + lamp;
          lenses.current!.setColorAt(index, color.set(lamp === active ? value : COLORS.OFF));
          // additive blending: black is invisible
          halos.current!.setColorAt(index, color.set(lamp === active ? value : "#000000"));
        }
        pools.current!.setColorAt(i * 2 + h, color.set(value));
      });
    });
    [lenses, halos, pools].forEach((mesh) => {
      if (mesh.current!.instanceColor) mesh.current!.instanceColor.needsUpdate = true;
    });
  }, [signals]);

  // Real coloured light only at the watched junction: four lights, whatever the grid size.
  useFrame(() => {
    const state = signals?.find((j) => j.id === `J${focus + 1}`);
    APPROACHES.filter((a) => a.index === focus).forEach((a, i) => {
      const light = lights.current[i];
      if (!light) return;
      const p = frame(a).at(laneCentre(1), JUNCTION_HALF);
      light.position.set(p.x, HEIGHT - 2, p.z);
      const lit = state && state.phase.startsWith(a.axis) && state.signal !== "ALL_RED";
      light.color.set(lit ? (state.signal === "GREEN" ? COLORS.GREEN : COLORS.YELLOW) : COLORS.RED);
    });
  });

  const count = APPROACHES.length;
  return (
    <group>
      <Instances key={`steel-${items.steel.length}`} items={items.steel} geometry={UNIT_BOX} material={assets.steel} />
      <Instances items={items.housings} geometry={UNIT_BOX} material={assets.housing} />
      {items.boards.map((list, i) => (
        <Instances key={`${i}-${list.length}`} items={list} geometry={assets.board} material={assets.boards[i]} />
      ))}
      <instancedMesh ref={lenses} args={[assets.lens, assets.lit, count * 6]} frustumCulled={false} />
      <instancedMesh ref={halos} args={[assets.halo, assets.halos, count * 6]} frustumCulled={false} />
      <instancedMesh ref={pools} args={[UNIT_FLAT, assets.pools, count * 2]} frustumCulled={false} />
      {[0, 1, 2, 3].map((i) => (
        <pointLight key={i} ref={(light) => void (lights.current[i] = light)} intensity={160} distance={34} decay={1.6} />
      ))}
    </group>
  );
}
```

**`frontend/src/components/hud/GridRadar.tsx`** (create or replace the whole file with this)

```tsx
import { useEffect, useRef } from "react";
import { useSignals, useSnapshot } from "../../store/simStore";
import type { JunctionState, Network, Side } from "../../types/simulation";
import { EXTENT, HEADING, angleOf, buildGeometry, junctionCentre, offsetPoint, type Point } from "../../utils/coordinates";

const SIZE = 600;
const SCALE = SIZE / (EXTENT * 2 + 20);
const SIGNAL = { GREEN: "#22e57a", YELLOW: "#ffb300", RED: "#ff3b3b" };
const toCanvas = (p: Point): [number, number] => [SIZE / 2 + p.x * SCALE, SIZE / 2 + p.z * SCALE];

interface Props {
  network: Network;
  junction: number;
  side: Side;
  onSelect: (junction: number) => void;
}

/** Top-down map: queue bars per approach, signal dots, and where the camera is. */
export default function GridRadar({ network, junction, side, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const snapshot = useSnapshot();
  const signals = useSignals();

  useEffect(() => {
    const c = canvas.current!.getContext("2d")!;
    const line = (a: Point, b: Point, color: string, width: number) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(...toCanvas(a));
      c.lineTo(...toCanvas(b));
      c.stroke();
    };
    c.fillStyle = "#141427";
    c.fillRect(0, 0, SIZE, SIZE);
    for (const at of [0, 1, 2]) {
      const p = junctionCentre(at, at);
      line({ x: -EXTENT, z: p.z }, { x: EXTENT, z: p.z }, "#34344f", 26);
      line({ x: p.x, z: -EXTENT }, { x: p.x, z: EXTENT }, "#34344f", 26);
    }

    const geometry = buildGeometry(network);
    for (const state of snapshot?.lanes ?? []) {
      const lane = geometry.get(state.id);
      if (!lane || state.occupancy <= 0) continue;
      const full = Math.min(1, state.occupancy);
      // drawn a little wider than the real road so it stays readable
      const lateral = lane.kind === "R" ? 6 : 15;
      const stop = offsetPoint(lane.centre, lane.heading, -28, lateral);
      const tail = offsetPoint(lane.centre, lane.heading, -28 - full * (lane.length - 20), lateral);
      line(stop, tail, state.blocked ? "#ff3b3b" : full > 0.5 ? "#ffb300" : "#4cc2ff", 5);
    }

    const states = new Map<string, JunctionState>(signals?.map((j) => [j.id, j]));
    for (let index = 0; index < 9; index++) {
      const centre = junctionCentre(Math.floor(index / 3), index % 3);
      const [x, y] = toCanvas(centre);
      const state = states.get(`J${index + 1}`);
      c.fillStyle = "#20203a";
      c.fillRect(x - 17, y - 17, 34, 34);
      for (const from of ["N", "E", "S", "W"] as Side[]) {
        const axis = from === "E" || from === "W" ? "EW" : "NS";
        const active = state && state.phase.startsWith(axis) && state.signal !== "ALL_RED" ? state : null;
        const [dx, dy] = toCanvas(offsetPoint(centre, HEADING[from], -22, 9));
        c.fillStyle = active ? SIGNAL[active.signal === "GREEN" ? "GREEN" : "YELLOW"] : SIGNAL.RED;
        c.beginPath();
        c.arc(dx, dy, 5.5, 0, Math.PI * 2);
        c.fill();
        // a small "R" tick marks the right-turn phase
        if (active?.phase.endsWith("_R")) {
          c.strokeStyle = "#ffffff";
          c.lineWidth = 2;
          c.stroke();
        }
      }
      c.fillStyle = "#ffffff";
      c.font = "bold 16px system-ui, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(`J${index + 1}`, x, y);
    }

    const centre = junctionCentre(Math.floor(junction / 3), junction % 3);
    const [x, y] = toCanvas(centre);
    c.strokeStyle = "#c084fc";
    c.lineWidth = 4;
    c.strokeRect(x - 30, y - 30, 60, 60);
    const heading = HEADING[side];
    const [ex, ey] = toCanvas(offsetPoint(centre, heading, -85, 9));
    const angle = -angleOf(heading.x, heading.z);
    c.fillStyle = "rgba(192,132,252,0.45)";
    c.beginPath();
    c.moveTo(ex, ey);
    c.arc(ex, ey, 62, angle - 0.5, angle + 0.5);
    c.fill();
  }, [snapshot, signals, network, junction, side]);

  return (
    <canvas
      ref={canvas}
      className="radar"
      width={SIZE}
      height={SIZE}
      aria-label="Top-down map of the 3 by 3 grid"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const cell = (fraction: number) => {
          const world = (fraction - 0.5) * (SIZE / SCALE);
          return Math.max(0, Math.min(2, Math.round(world / junctionCentre(0, 2).x) + 1));
        };
        onSelect(cell((event.clientY - box.top) / box.height) * 3 + cell((event.clientX - box.left) / box.width));
      }}
    />
  );
}
```

**`frontend/src/components/hud/Panel.tsx`** (create or replace the whole file with this)

```tsx
import { useState } from "react";
import { command } from "../../api";
import { useSnapshot } from "../../store/simStore";
import type { Network, Side, Snapshot, WorldName } from "../../types/simulation";
import type { View } from "../scene/CameraRig";
import GridRadar from "./GridRadar";

const SIDES: { side: Side; label: string }[] = [
  { side: "W", label: "Eastbound" },
  { side: "E", label: "Westbound" },
  { side: "S", label: "Northbound" },
  { side: "N", label: "Southbound" },
];
const DIRECTION = { W: "EB", E: "WB", S: "NB", N: "SB" } as const;
const OPPOSITE = { W: "E", E: "W", N: "S", S: "N" } as const;

function Comparison({ snapshot }: { snapshot: Snapshot | null }) {
  const adaptive = snapshot?.metrics.adaptive.mean_delay_s ?? 0;
  const fixed = snapshot?.metrics.fixed.mean_delay_s ?? 0;
  const change = fixed > 0 ? Math.round(((fixed - adaptive) / fixed) * 100) : 0;
  const most = Math.max(adaptive, fixed, 1);
  return (
    <section>
      <h2>Average delay per vehicle</h2>
      {([["Max-Pressure", adaptive, "good"], ["Fixed timer", fixed, "plain"]] as const).map(([name, value, tone]) => (
        <div className="bar" key={name}>
          <span>{name}</span>
          <div><i className={tone} style={{ width: `${(value / most) * 100}%` }} /></div>
          <b>{value.toFixed(1)} s</b>
        </div>
      ))}
      <p className={(snapshot?.tick ?? 0) < 300 ? "verdict" : change >= 0 ? "verdict good" : "verdict bad"}>
        {(snapshot?.tick ?? 0) < 300
          ? "Warming up: early numbers swing a lot"
          : `Max-Pressure is ${Math.abs(change)}% ${change >= 0 ? "lower" : "higher"} than the fixed timer`}
      </p>
    </section>
  );
}

interface Props {
  network: Network | null;
  view: View;
  onView: (junction: number, side: Side) => void;
  world: WorldName;
  onWorld: (world: WorldName) => void;
  connected: boolean;
}

export default function Panel({ network, view, onView, world, onWorld, connected }: Props) {
  const snapshot = useSnapshot();
  const [error, setError] = useState("");
  const send = (path: string, body?: object) => {
    setError("");
    command(path, body).catch((reason: Error) => setError(reason.message));
  };

  const name = `J${view.junction + 1}`;
  const lineNumber = view.side === "W" || view.side === "E" ? Math.floor(view.junction / 3) + 1 : (view.junction % 3) + 1;
  const rush = snapshot?.events.rush_hour_s_left ?? 0;
  const block = snapshot?.events.block;
  const rushDirection = snapshot?.events.rush_hour_direction ?? "EB";
  const heading = SIDES.find((s) => s.side === view.side)!.label.toLowerCase();

  return (
    <aside className="panel">
      <header>
        <h1>Adaptive Traffic Corridor</h1>
        <span className={connected ? "badge" : "badge bad"}>
          {connected ? `tick ${snapshot?.tick ?? 0} · ${snapshot?.vehicles.length ?? 0} vehicles` : "disconnected"}
        </span>
      </header>

      <div className="row">
        <button className="primary" onClick={() => send(`sim/${snapshot?.running ? "pause" : "start"}`)}>
          {snapshot?.running ? "Pause" : "Start"}
        </button>
        <button onClick={() => send("sim/reset", { seed: 42 })}>Reset</button>
      </div>
      <div className="row">
        {[1, 2, 4].map((speed) => (
          <button
            key={speed}
            className={snapshot?.speed === speed ? "active small" : "small"}
            onClick={() => send("sim/speed", { speed })}
          >
            {speed}x speed
          </button>
        ))}
      </div>
      <div className="row">
        {(["adaptive", "fixed"] as WorldName[]).map((option) => (
          <button key={option} className={world === option ? "active" : ""} onClick={() => onWorld(option)}>
            {option === "adaptive" ? "Max-Pressure" : "Fixed timer"}
          </button>
        ))}
      </div>

      <section>
        <h2>Chaos</h2>
        <button className="chaos" onClick={() => send("chaos/rush-hour", { direction: DIRECTION[view.side], duration_s: 180 })}>
          Rush-hour surge, {heading} {rush > 0 && <em>{rushDirection} · {rush} s</em>}
        </button>
        {rush > 0 && rushDirection !== "EB" && (
          <p className="verdict">The fixed timer has a tuned rush plan for eastbound only.</p>
        )}
        <button className="chaos" onClick={() => send("chaos/block-junction", { junction_id: name, direction: DIRECTION[view.side], duration_s: 120 })}>
          Block {name} {block && <em>{block.junction_id} · {block.s_left} s</em>}
        </button>
        <button className="chaos" onClick={() => send("chaos/ambulance", { entry: `${view.side}${lineNumber}`, exit: `${OPPOSITE[view.side]}${lineNumber}` })}>
          Dispatch ambulance through {name}
        </button>
        {error && <p className="verdict bad">{error}</p>}
      </section>

      <Comparison snapshot={snapshot} />

      {network && (
        <GridRadar network={network} junction={view.junction} side={view.side} onSelect={(j) => onView(j, view.side)} />
      )}

      <section>
        <h2>Camera</h2>
        <div className="junctions">
          {Array.from({ length: 9 }, (_, i) => (
            <button key={i} className={view.junction === i ? "active" : ""} onClick={() => onView(i, view.side)}>
              J{i + 1}
            </button>
          ))}
        </div>
        <div className="row">
          {SIDES.map(({ side, label }) => (
            <button key={side} className={view.side === side ? "active small" : "small"} onClick={() => onView(view.junction, side)}>
              {label}
            </button>
          ))}
        </div>
      </section>

      <footer id="stats">– FPS</footer>
    </aside>
  );
}
```

From `frontend/`:
```powershell
npm test
npm run build
```
Expected: 10 tests pass and the build succeeds (chunk size warning is normal).

**You run this part.** From the repository root. `--build` is needed because the backend changed:
```powershell
docker compose up -d --build
cd frontend
npm run dev
```

| # | Check | Pass |
|---|---|---|
| 1 | Pick Northbound: the button reads "Rush-hour surge, northbound" and northbound queues grow on the map | [ ] |
| 2 | 1x, 2x, 4x change how fast cars and lights move | [ ] |
| 3 | At 1x, queued cars start moving as their light turns green | [ ] |

```powershell
git add frontend
git commit -m "feat: add speed control and match signals to vehicle motion"
git push
```

## Part C: prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_4C.md. Implement Part B exactly, one step at a time.

- Copy the given code exactly. No own design, renaming, improvements or refactors.
- Create or replace only the files named in the current step. Do not delete files.
- Add no dependency. Do not alter existing tests or expected values.
- Do not start "npm run dev", uvicorn or Docker; I run those checks myself.
- On ANY issue (failed test, type error, unexpected output), STOP, report the exact output,
  give at most two options, and wait. No git commands that change the repository.

First reply with your plan only and wait for "Approved". Stop after each step so I can commit.
At every stop, summarise: files created, files modified, commands with real output, test
results, results next to the expected values, deviations, open questions.
```
