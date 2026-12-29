# Phase 3: API, WebSocket, PostgreSQL and Docker

Copy the code exactly. Controller behaviour does not change, so all earlier numbers must still hold. Where this file differs from `PROJECT_PLAN.md`, this file wins.

Design notes:
- Commands are applied directly by `async` handlers. They run on the same event loop as the tick, so they always land between ticks and no command queue is needed.
- Metrics are stored once every 5 ticks, one row per mode for the whole network.
- During a live rush hour the fixed timer switches to its tuned rush plan, so the comparison stays fair.

## Part A: Steps for you

1. Move `PHASE_2C.md` to `docs/`, save this file as `Current plan/PHASE_3.md`, and replace `PROJECT_PLAN.md`.
2. Commit, then start a new opencode session in Plan mode with the prompt in Part C.

```powershell
Move-Item "Current plan\PHASE_2C.md" docs\PHASE_2C.md
git add -A "Current plan" docs/PHASE_2C.md
git commit -m "docs: add phase 3 spec"
git push
```

## Part B: Implementation steps

### Step 1: Dependencies and decision reasons

**`backend/requirements.txt`** (replace the whole file with this)

```text
fastapi==0.168.4
uvicorn[standard]==0.58.0
pydantic==2.14.4
sqlalchemy[asyncio]==2.1.10
asyncpg==0.32.0
pytest==9.2.0
httpx==0.29.0
aiosqlite==0.22.1
```

**`backend/app/simulation/max_pressure.py`** (apply exactly this change)

```diff
--- a/backend/app/simulation/max_pressure.py
+++ b/backend/app/simulation/max_pressure.py
@@ -9,6 +9,7 @@
     def __init__(self, cfg):
         self.cfg = cfg
         self.override = False
+        self.reasons = {}
 
     def attach(self, world):
         self.world = world
@@ -76,25 +77,31 @@
         requests = self.preemption.requests(self.world, junction, t)
         if requests:
             self.override = True
+            self.reasons[junction.id] = "EMERGENCY"
             return requests[0]
         if signal.state != "GREEN":
             return current
         if signal.green_ticks < cfg.min_green_s:
+            self.reasons[junction.id] = "MIN_GREEN"
             return current
         others = [p for p in junction.phases if p != current and demand[p]]
         overdue = [p for p in others if t - self.waiting_since[(junction.id, p)] >= cfg.max_wait_s]
         if overdue:
+            self.reasons[junction.id] = "STARVATION"
             return min(overdue, key=lambda p: self.waiting_since[(junction.id, p)])
         if others and signal.green_ticks >= cfg.max_green_s:
+            self.reasons[junction.id] = "MAX_GREEN"
             return max(others, key=lambda p: self._pressure(junction, p))
         if t % cfg.decision_interval_s:
             return current
         candidates = [p for p in junction.phases if demand[p]]
         if not candidates:
+            self.reasons[junction.id] = "NO_DEMAND"
             return current
 
         def score(phase):
             margin = cfg.switch_margin if phase == current else 0.0
             return self._pressure(junction, phase) + margin, phase == current
 
+        self.reasons[junction.id] = "MAX_PRESSURE"
         return max(candidates, key=score)
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m pip install -r requirements.txt
..\venv\Scripts\python.exe -m pytest -q
..\venv\Scripts\python.exe -m scripts.run_console --seed 42 --controller max_pressure
```

Expected: 33 passed, and `mean_delay_s` still 69.94.

Commit from the project root:

```powershell
git add backend/requirements.txt backend/app/simulation/max_pressure.py
git status
git commit -m "feat: record max-pressure decision reasons"
git push
```

### Step 2: Live simulation (no web code)

**`backend/app/simulation/plans.py`** (replace the whole file with this)

```python
from dataclasses import replace

# Fixed-timer plans found by scripts/tune_fixed.py: (greens, column offset, row offset).
FIXED_PLANS = {
    "normal": ((20, 10, 20, 10), 21, 21),
    "rush": ((50, 10, 35, 10), 14, 19),
}


def fixed_config(cfg, name):
    greens, dx, dy = FIXED_PLANS[name]
    return replace(
        cfg,
        fixed_greens=greens,
        fixed_offsets=tuple(col * dx for col in range(cfg.cols)),
        fixed_row_offsets=tuple(row * dy for row in range(cfg.rows)),
    )
```

**`backend/app/simulation/live.py`** (replace the whole file with this)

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
        self.block = None
        self._seen_events = {name: 0 for name in WORLDS}
        self.new_events = []

    def _use_plan(self, name):
        if name != self.plan:
            self.plan = name
            self.worlds["fixed"].controller = FixedTimer(fixed_config(self.cfg, name))

    def step(self):
        self._use_plan("rush" if self.tick < self.rush_until else "normal")
        arrivals = self.spawner.step(self.tick)
        for name, world in self.worlds.items():
            world.step(self.tick, arrivals)
            for event in world.events[self._seen_events[name]:]:
                self.new_events.append((self.tick, event["type"], {"world": name, "lanes": event["lanes"]}))
            self._seen_events[name] = len(world.events)
        self.tick += 1

    def _record(self, kind, payload):
        self.new_events.append((self.tick, kind, payload))

    def rush_hour(self, duration_s):
        self.rush_until = self.tick + duration_s
        self.spawner.rush = (self.tick, self.rush_until)
        self._record("RUSH_HOUR", {"direction": "EB", "duration_s": duration_s})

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

**`backend/tests/test_live.py`** (replace the whole file with this)

```python
import pytest

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.live import LiveSimulation
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner


def test_adaptive_world_matches_the_console_runner():
    sim = LiveSimulation(Config(), 42)
    for _ in range(600):
        sim.step()
    assert sim.metrics()["adaptive"]["mean_delay_s"] == 56.47
    assert sim.metrics()["adaptive"]["generated"] == sim.metrics()["fixed"]["generated"] == 881


def test_same_seed_after_reset_gives_the_same_result():
    sim = LiveSimulation(Config(), 7)
    for _ in range(200):
        sim.step()
    first = sim.metrics()
    sim.reset(7)
    for _ in range(200):
        sim.step()
    assert sim.metrics() == first


def test_commands_apply_to_both_worlds():
    sim = LiveSimulation(Config(), 42)
    sim.block_junction("J5", "EB", 60)
    sim.ambulance("W2", "E2")
    for world in sim.worlds.values():
        assert world.blocks == [("J5", "W", 60)]
        assert [v.type for v in world.network.lanes["W2_J4_TL"].backlog] == ["ambulance"]
    assert [kind for _, kind, _ in sim.drain_events()] == ["BLOCK", "AMBULANCE"]


def test_rush_hour_switches_the_fixed_timer_plan_and_back():
    sim = LiveSimulation(Config(), 42)
    sim.rush_hour(30)
    sim.step()
    assert sim.plan == "rush"
    assert sim.worlds["fixed"].controller.cfg.fixed_greens == (50, 10, 35, 10)
    for _ in range(30):
        sim.step()
    assert sim.plan == "normal"


@pytest.mark.parametrize("entry, exit_, expected", [
    ("W2", "E2", ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")),
    ("N1", "S1", ("N1_J1_TL", "J1_J4_TL", "J4_J7_TL")),
    ("E3", "W3", ("E3_J9_TL", "J9_J8_TL", "J8_J7_TL")),
])
def test_straight_routes(entry, exit_, expected):
    assert LiveSimulation(Config(), 1).straight_route(entry, exit_) == expected


@pytest.mark.parametrize("entry, exit_", [("W2", "E1"), ("X1", "Y1"), ("J4", "E2")])
def test_bad_ambulance_routes_are_rejected(entry, exit_):
    with pytest.raises(ValueError):
        LiveSimulation(Config(), 1).ambulance(entry, exit_)


def test_snapshot_lists_every_vehicle_once():
    sim = LiveSimulation(Config(), 42)
    for _ in range(120):
        sim.step()
    snapshot = sim.snapshot("adaptive")
    ids = [v["id"] for v in snapshot["vehicles"]]
    lanes = sim.worlds["adaptive"].network.lanes.values()
    assert len(ids) == len(set(ids)) == sum(lane.occupancy_count for lane in lanes)
    assert len(snapshot["lanes"]) == 72 and len(snapshot["junctions"]) == 9
    assert all(0 <= v["pos_m"] <= 210 for v in snapshot["vehicles"])
```

Run from `backend/`: `..\venv\Scripts\python.exe -m pytest tests/test_live.py -v`. Expected: 11 passed.

Commit from the project root:

```powershell
git add backend/app/simulation/plans.py backend/app/simulation/live.py backend/tests/test_live.py
git status
git commit -m "feat: add live dual-world simulation"
git push
```

### Step 3: API, WebSocket and storage

Create these as empty files: `backend/app/api/__init__.py`, `backend/app/db/__init__.py`, `backend/app/schemas/__init__.py`.

**`backend/app/core/settings.py`** (replace the whole file with this)

```python
import os
from dataclasses import dataclass, field


def _env(name, default):
    return field(default_factory=lambda: os.getenv(name, default))


@dataclass
class Settings:
    database_url: str = _env("DATABASE_URL", "postgresql+asyncpg://traffic:traffic@localhost:5432/traffic")
    cors_origins: str = _env("CORS_ORIGINS", "http://localhost:5173")
    sim_speed: float = field(default_factory=lambda: float(os.getenv("SIM_SPEED", "1.0")))
    seed: int = field(default_factory=lambda: int(os.getenv("SEED", "42")))
    metrics_every_ticks: int = 5
    flush_every_s: float = 5.0
```

**`backend/app/schemas/messages.py`** (replace the whole file with this)

```python
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Command(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Reset(Command):
    seed: int = 42


class RushHour(Command):
    direction: Literal["EB"] = "EB"
    duration_s: int = Field(600, ge=30, le=3600)


class BlockJunction(Command):
    junction_id: str = "J5"
    direction: Literal["EB", "WB", "NB", "SB"] = "EB"
    duration_s: int = Field(120, ge=10, le=600)


class Ambulance(Command):
    entry: str = "W2"
    exit: str = "E2"
```

**`backend/app/db/models.py`** (replace the whole file with this)

```python
import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Uuid, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class SimulationRun(Base):
    __tablename__ = "simulation_run"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    seed: Mapped[int]
    config: Mapped[dict] = mapped_column(JSON)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TickMetric(Base):
    __tablename__ = "tick_metric"
    __table_args__ = (Index("ix_tick_metric_run_mode_tick", "run_id", "mode", "tick"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_run.id"))
    tick: Mapped[int]
    mode: Mapped[str]
    total_queue: Mapped[int]
    finished: Mapped[int]
    mean_delay_s: Mapped[float]


class Event(Base):
    __tablename__ = "event"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_run.id"), index=True)
    tick: Mapped[int]
    type: Mapped[str]
    payload: Mapped[dict] = mapped_column(JSON)
```

**`backend/app/db/session.py`** (replace the whole file with this)

```python
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine


def make_engine(database_url):
    engine = create_async_engine(database_url, pool_pre_ping=True)
    return engine, async_sessionmaker(engine, expire_on_commit=False)
```

**`backend/app/db/writer.py`** (replace the whole file with this)

```python
import logging
from collections import deque

from app.db.models import Base

logger = logging.getLogger(__name__)
MAX_PENDING_ROWS = 5000


class MetricsWriter:
    """Buffers rows and writes them in batches. A database outage never stops the simulation."""

    def __init__(self, engine, sessions):
        self.engine = engine
        self.sessions = sessions
        self.runs = []
        self.rows = deque(maxlen=MAX_PENDING_ROWS)
        self.ready = False
        self.healthy = False

    def add_run(self, run):
        self.runs.append(run)

    def add(self, row):
        self.rows.append(row)

    async def flush(self):
        runs, rows = list(self.runs), list(self.rows)
        self.runs.clear()
        self.rows.clear()
        try:
            if not self.ready:
                async with self.engine.begin() as connection:
                    await connection.run_sync(Base.metadata.create_all)
                self.ready = True
            async with self.sessions() as session, session.begin():
                session.add_all(runs)
                await session.flush()
                session.add_all(rows)
            self.healthy = True
        except Exception as error:  # any database problem: keep the data and retry later
            if self.healthy or not self.ready:
                logger.warning("database unavailable: %s", error)
            self.healthy = False
            self.runs[:0] = runs
            newer = list(self.rows)
            self.rows.clear()
            self.rows.extend(rows + newer)
```

**`backend/app/api/service.py`** (replace the whole file with this)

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
            await asyncio.sleep(1.0 / self.settings.sim_speed)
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
        return {**self.sim.snapshot(world), "run_id": str(self.run_id), "running": self.running}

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

**`backend/app/api/routes.py`** (replace the whole file with this)

```python
import uuid

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy import select

from app.db.models import Event, TickMetric
from app.schemas.messages import Ambulance, BlockJunction, Reset, RushHour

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


@router.post("/api/chaos/rush-hour", status_code=202)
async def rush_hour(request: Request, body: RushHour):
    return _command(request, "rush_hour", body.duration_s)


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

**`backend/app/api/websocket.py`** (replace the whole file with this)

```python
import asyncio
import contextlib
from typing import Literal

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter()


async def _send(websocket, queue):
    while True:
        await websocket.send_json(await queue.get())


async def _wait_for_close(websocket):
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@router.websocket("/ws/simulation")
async def simulation(websocket: WebSocket, world: Literal["adaptive", "fixed"] = "adaptive"):
    service = websocket.app.state.service
    await websocket.accept()
    queue = asyncio.Queue(maxsize=1)
    queue.put_nowait(service.message(world))
    service.clients[world].add(queue)
    tasks = [asyncio.create_task(_send(websocket, queue)), asyncio.create_task(_wait_for_close(websocket))]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        service.clients[world].discard(queue)
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError):
                await task
```

**`backend/app/main.py`** (replace the whole file with this)

```python
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api import routes, websocket
from app.api.service import SimulationService
from app.core.settings import Settings
from app.db.session import make_engine
from app.db.writer import MetricsWriter


def create_app(settings=None):
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app):
        engine, sessions = make_engine(settings.database_url)
        app.state.service = SimulationService(settings, MetricsWriter(engine, sessions))
        app.state.service.start_background()
        yield
        await app.state.service.stop_background()
        await engine.dispose()

    app = FastAPI(title="Adaptive Traffic Corridor", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins.split(","),
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(routes.router)
    app.include_router(websocket.router)
    return app


app = create_app()
```

**`backend/tests/test_api.py`** (replace the whole file with this)

```python
import time

import pytest
from fastapi.testclient import TestClient

from app.core.settings import Settings
from app.main import create_app


def _settings(url):
    return Settings(database_url=url, sim_speed=200.0, flush_every_s=0.05)


def _wait(condition):
    for _ in range(200):
        if condition():
            return True
        time.sleep(0.02)
    return False


@pytest.fixture
def client(tmp_path):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    with TestClient(create_app(_settings(url))) as test_client:
        yield test_client


def test_start_streams_snapshots_and_saves_history(client):
    with client.websocket_connect("/ws/simulation?world=fixed") as socket:
        assert socket.receive_json()["tick"] == 0
        assert client.post("/api/sim/start").status_code == 202
        message = socket.receive_json()
        while message["tick"] < 10:
            message = socket.receive_json()
        assert message["world"] == "fixed"
        assert set(message["metrics"]) == {"adaptive", "fixed"}
    client.post("/api/sim/pause")
    assert _wait(lambda: client.get("/api/metrics/history").json().get("metrics"))
    assert client.get("/health").json() == {"status": "ok", "running": False, "database": True}


def test_commands_are_validated_and_logged(client):
    assert client.post("/api/chaos/rush-hour", json={}).status_code == 202
    assert client.post("/api/chaos/block-junction", json={"junction_id": "J99"}).status_code == 422
    assert client.post("/api/chaos/ambulance", json={"entry": "W2", "exit": "E1"}).status_code == 422
    assert client.post("/api/chaos/rush-hour", json={"duration_s": 1}).status_code == 422
    assert client.post("/api/chaos/ambulance", json={}).status_code == 202
    assert _wait(lambda: len(client.get("/api/metrics/history").json().get("events", [])) == 2)


def test_reset_starts_a_new_run(client):
    first = client.post("/api/sim/reset", json={"seed": 1}).json()
    second = client.post("/api/sim/reset", json={"seed": 2}).json()
    assert first["run_id"] != second["run_id"]
    assert second["tick"] == 0 and second["seed"] == 2


def test_network_geometry(client):
    body = client.get("/api/network").json()
    assert len(body["junctions"]) == 9 and len(body["lanes"]) == 72


def test_simulation_keeps_running_without_a_database():
    url = "postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none"
    with TestClient(create_app(_settings(url))) as client:
        assert _wait(lambda: client.post("/api/sim/start").json()["tick"] > 10)
        assert client.get("/health").json()["database"] is False
        assert client.get("/api/metrics/history").status_code == 503
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m pytest -q
```

Expected: 49 passed. One deprecation warning about `httpx` is expected and can be ignored.

Then try it without a database:

```powershell
..\venv\Scripts\python.exe -m uvicorn app.main:app
```

Open http://localhost:8000/docs, run `POST /api/sim/start`, then `GET /health`. It should show `running: true` and `database: false`. A "database unavailable" warning in the console is expected. Stop with Ctrl+C.

Commit from the project root:

```powershell
git add backend/app/api backend/app/db backend/app/schemas backend/app/core/settings.py backend/app/main.py backend/tests/test_api.py
git status
git commit -m "feat: add REST, WebSocket and metrics storage"
git push
```

### Step 4: Docker

**`backend/Dockerfile`** (replace the whole file with this)

```dockerfile
FROM python:3.12-slim

WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

# One worker only: the simulation lives in this process.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
```

**`backend/.dockerignore`** (replace the whole file with this)

```text
__pycache__/
*.py[cod]
.pytest_cache/
tests/
.env
```

**`docker-compose.yml`** (replace the whole file with this)

```yaml
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: traffic
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-traffic}
      POSTGRES_DB: traffic
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U traffic -d traffic"]
      interval: 5s
      timeout: 3s
      retries: 10

  api:
    build: ./backend
    environment:
      DATABASE_URL: postgresql+asyncpg://traffic:${POSTGRES_PASSWORD:-traffic}@db:5432/traffic
      CORS_ORIGINS: ${CORS_ORIGINS:-http://localhost:5173}
      SIM_SPEED: ${SIM_SPEED:-1.0}
      SEED: ${SEED:-42}
    ports:
      - "127.0.0.1:8000:8000"
    depends_on:
      db:
        condition: service_healthy

volumes:
  pgdata:
```

**`.env.example`** (replace the whole file with this)

```text
# Copy to .env to override the defaults in docker-compose.yml
POSTGRES_PASSWORD=traffic
CORS_ORIGINS=http://localhost:5173
SIM_SPEED=1.0
SEED=42
```

Run from the project root with Docker Desktop running:

```powershell
docker compose up --build -d
Invoke-RestMethod -Method Post http://localhost:8000/api/sim/start
Start-Sleep 20
Invoke-RestMethod http://localhost:8000/health
(Invoke-RestMethod http://localhost:8000/api/metrics/history).metrics | Select-Object -Last 4
Invoke-RestMethod -Method Post http://localhost:8000/api/chaos/ambulance -ContentType "application/json" -Body "{}"
docker compose logs api --tail 20
docker compose down
```

Expected: `database` is `True`, the history shows rows for both `adaptive` and `fixed`, and the logs contain no errors.

Commit from the project root:

```powershell
git add backend/Dockerfile backend/.dockerignore docker-compose.yml .env.example
git status
git commit -m "feat: run api and postgres with docker compose"
git push
```

## Part C: Prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_3.md. Implement Part B exactly, one step at a time.

- Copy the given code and diffs exactly. No own design, renaming, improvements or refactors.
- Touch only the files named in the current step. Add no dependency beyond requirements.txt.
- Empty placeholder files that already exist may be filled only if the step names them.
- Do not start long-running servers or Docker; I run the uvicorn and Docker checks myself.
- On ANY issue, failed install, or a number differing from the expected values, STOP,
  report the exact output, and ask before doing anything. No git commands that change
  the repository.

First reply with your plan only and wait for "Approved". At every stop, summarise:
files created, files modified, commands with real output, test results, results next
to the expected values, deviations, open questions.
```
