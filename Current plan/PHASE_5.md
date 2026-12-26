# Phase 5: decision panel and delay chart

Shows what the controller sees at the watched junction and why the light changed, and plots average
delay for both controllers over time. Signal behaviour does not change, so your benchmarks still hold.

## Part A: your steps

1. Check that Phase 4E is committed (`git status` should be clean apart from your plan files).
2. Move `Current plan\PHASE_4E.md` to `docs\`, save this file as `Current plan\PHASE_5.md`, replace
   `Current plan\PROJECT_PLAN.md` with the new copy, then:
```powershell
git add "Current plan" docs
git commit -m "docs: start phase 5"
git push
```
3. New opencode session in Plan mode with the prompt from Part C.

## Part B: implementation

### Step 1: backend records its decisions

**`backend/app/simulation/max_pressure.py`** (create or replace the whole file with this)

```python
from collections import deque

from app.simulation.preemption import Preemption

_LEFT = {"E": "N", "N": "W", "W": "S", "S": "E"}
_RIGHT = {v: k for k, v in _LEFT.items()}
_OPP = {"N": "S", "S": "N", "E": "W", "W": "E"}


class MaxPressure:
    def __init__(self, cfg):
        self.cfg = cfg
        self.override = False
        self.reasons = {}
        self.log = {}

    def attach(self, world):
        self.world = world
        self.preemption = Preemption(self.cfg)
        self.waiting_since = {}
        cfg = self.cfg
        net = world.network
        by_approach = {(l.junction_id, l.side, l.kind): i for i, l in net.lanes.items()}
        pos = {(j.row, j.col): j.id for j in net.junctions.values()}
        delta = {"N": (-1, 0), "E": (0, 1), "S": (1, 0), "W": (0, -1)}
        through = cfg.p_through / (cfg.p_through + cfg.p_left)
        right = 1 - cfg.p_through - cfg.p_left
        self.downstream = {}
        for lane_id, lane in net.lanes.items():
            j = net.junctions[lane.junction_id]
            heading = _OPP[lane.side]
            if lane.kind == "TL":
                turns = [(heading, through), (_LEFT[heading], 1 - through)]
            else:
                turns = [(_RIGHT[heading], 1.0)]
            out = []
            for new_heading, share in turns:
                dr, dc = delta[new_heading]
                nxt = pos.get((j.row + dr, j.col + dc))
                if nxt:
                    side = _OPP[new_heading]
                    out.append((by_approach[(nxt, side, "TL")], share * (1 - right)))
                    out.append((by_approach[(nxt, side, "R")], share * right))
            self.downstream[lane_id] = out

    def _eligible(self, junction, phase):
        lanes = self.world.network.lanes
        result = []
        for lane_id in junction.phases[phase]:
            lane = lanes[lane_id]
            if not lane.queue:
                continue
            head = lane.queue[0]
            if (self.cfg.spillback_guard and head.route_index + 1 < len(head.route)
                    and lanes[head.route[head.route_index + 1]].blocked):
                continue
            result.append(lane_id)
        return result

    def _pressure(self, junction, phase):
        lanes = self.world.network.lanes
        total = 0.0
        for lane_id in self._eligible(junction, phase):
            out = sum(r * len(lanes[n].queue) for n, r in self.downstream[lane_id])
            total += self.cfg.saturation_vps * (len(lanes[lane_id].queue) - out)
        return round(total, 6)

    def explain(self, junction, t):
        """What the controller sees for each phase. Reading this changes nothing."""
        rows = []
        for phase, lane_ids in junction.phases.items():
            queue = sum(len(self.world.network.lanes[i].queue) for i in lane_ids)
            since = self.waiting_since.get((junction.id, phase))
            rows.append({
                "phase": phase,
                "queue": queue,
                "pressure": round(self._pressure(junction, phase), 1),
                "waiting_s": 0 if since is None else t - since,
                "held": queue > 0 and not self._eligible(junction, phase),
            })
        return rows

    def requested_phase(self, junction, signal, t):
        chosen = self._choose(junction, signal, t)
        if signal.state == "GREEN" and chosen != signal.phase:
            self.log.setdefault(junction.id, deque(maxlen=5)).appendleft({
                "tick": t,
                "from_phase": signal.phase,
                "to_phase": chosen,
                "reason": self.reasons[junction.id],
                "phases": self.explain(junction, t),
            })
        return chosen

    def _choose(self, junction, signal, t):
        cfg = self.cfg
        self.override = False
        current = signal.phase
        demand = {p: bool(self._eligible(junction, p)) for p in junction.phases}
        for p in junction.phases:
            key = (junction.id, p)
            if (p == current and signal.state == "GREEN") or not demand[p]:
                self.waiting_since.pop(key, None)
            else:
                self.waiting_since.setdefault(key, t)

        requests = self.preemption.requests(self.world, junction, t)
        if requests:
            self.override = True
            self.reasons[junction.id] = "EMERGENCY"
            return requests[0]
        if signal.state != "GREEN":
            return current
        if signal.green_ticks < cfg.min_green_s:
            self.reasons[junction.id] = "MIN_GREEN"
            return current
        others = [p for p in junction.phases if p != current and demand[p]]
        overdue = [p for p in others if t - self.waiting_since[(junction.id, p)] >= cfg.max_wait_s]
        if overdue:
            self.reasons[junction.id] = "STARVATION"
            return min(overdue, key=lambda p: self.waiting_since[(junction.id, p)])
        if others and signal.green_ticks >= cfg.max_green_s:
            self.reasons[junction.id] = "MAX_GREEN"
            return max(others, key=lambda p: self._pressure(junction, p))
        if t % cfg.decision_interval_s:
            return current
        candidates = [p for p in junction.phases if demand[p]]
        if not candidates:
            self.reasons[junction.id] = "NO_DEMAND"
            return current

        def score(phase):
            margin = cfg.switch_margin if phase == current else 0.0
            return self._pressure(junction, phase) + margin, phase == current

        self.reasons[junction.id] = "MAX_PRESSURE"
        return max(candidates, key=score)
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
                "phases": self._phases(world, junction_id),
                "log": list(getattr(world.controller, "log", {}).get(junction_id, [])),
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

    def _phases(self, world, junction_id):
        junction = world.network.junctions[junction_id]
        if hasattr(world.controller, "explain"):
            return world.controller.explain(junction, self.tick)
        # The fixed timer looks at no traffic; only the queues are worth showing.
        return [{
            "phase": phase,
            "queue": sum(len(world.network.lanes[i].queue) for i in lane_ids),
            "pressure": None,
            "waiting_s": 0,
            "held": False,
        } for phase, lane_ids in junction.phases.items()]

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

**`backend/tests/test_explain.py`** (create or replace the whole file with this)

```python
from app.core.config import Config
from app.simulation.live import LiveSimulation

PHASES = {"EW_TL", "EW_R", "NS_TL", "NS_R"}


def run(ticks):
    sim = LiveSimulation(Config(), 42)
    for _ in range(ticks):
        sim.step()
    return sim


def test_snapshot_shows_every_phase_and_its_queue():
    sim = run(300)
    for name in ("adaptive", "fixed"):
        snapshot = sim.snapshot(name)
        total = sum(row["queue"] for j in snapshot["junctions"] for row in j["phases"])
        assert total == sim.queue_totals(name)
        assert all({row["phase"] for row in j["phases"]} == PHASES for j in snapshot["junctions"])


def test_only_the_adaptive_controller_has_scores_and_a_log():
    sim = run(300)
    adaptive = sim.snapshot("adaptive")["junctions"]
    fixed = sim.snapshot("fixed")["junctions"]
    assert all(row["pressure"] is not None for j in adaptive for row in j["phases"])
    assert all(row["pressure"] is None for j in fixed for row in j["phases"])
    assert all(j["log"] == [] for j in fixed)


def test_log_keeps_the_latest_switches_newest_first():
    sim = run(600)
    for junction in sim.snapshot("adaptive")["junctions"]:
        log = junction["log"]
        assert 0 < len(log) <= 5
        assert [e["tick"] for e in log] == sorted((e["tick"] for e in log), reverse=True)
        for entry in log:
            assert entry["from_phase"] != entry["to_phase"]
            assert entry["reason"] in {"MAX_PRESSURE", "MAX_GREEN", "STARVATION", "EMERGENCY"}


def test_reading_the_explanation_does_not_change_the_run():
    watched, unwatched = LiveSimulation(Config(), 42), run(600)
    for _ in range(600):
        watched.step()
        watched.snapshot("adaptive")
    assert watched.metrics() == unwatched.metrics()
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m pytest -q
```

Expected: `61 passed` (one Starlette warning is normal).

Commit:
```powershell
git add backend/app backend/tests/test_explain.py
git commit -m "feat: record why each signal changed"
git push
```

### Step 2: panel and chart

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

export interface PhaseInfo {
  phase: Phase;
  queue: number;
  /** null under the fixed timer, which does not look at traffic */
  pressure: number | null;
  waiting_s: number;
  /** vehicles are waiting but the road ahead is full */
  held: boolean;
}

export interface Decision {
  tick: number;
  from_phase: Phase;
  to_phase: Phase;
  reason: string;
  phases: PhaseInfo[];
}

export interface JunctionState {
  id: string;
  phase: Phase;
  signal: SignalState;
  elapsed_s: number;
  reason: string;
  phases: PhaseInfo[];
  log: Decision[];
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

**`frontend/src/utils/history.ts`** (create or replace the whole file with this)

```ts
export interface DelayPoint {
  tick: number;
  adaptive: number;
  fixed: number;
}

const EVERY = 5; // ticks between points
const LIMIT = 240; // 20 simulated minutes

/** Adds a point to the delay history. Returns the same array when nothing changes. */
export function addPoint(history: DelayPoint[], point: DelayPoint): DelayPoint[] {
  const last = history.at(-1);
  if (last && point.tick < last.tick) return [point];
  if (last && point.tick - last.tick < EVERY) return history;
  return [...history, point].slice(-LIMIT);
}
```

**`frontend/src/utils/history.test.ts`** (create or replace the whole file with this)

```ts
import { describe, expect, it } from "vitest";
import { addPoint, type DelayPoint } from "./history";

const point = (tick: number): DelayPoint => ({ tick, adaptive: 1, fixed: 2 });

describe("delay history", () => {
  it("keeps one point every five ticks", () => {
    let history: DelayPoint[] = [];
    for (let tick = 1; tick <= 20; tick++) history = addPoint(history, point(tick));
    expect(history.map((p) => p.tick)).toEqual([1, 6, 11, 16]);
  });

  it("starts again when the simulation is reset", () => {
    expect(addPoint([point(100)], point(0))).toEqual([point(0)]);
  });

  it("drops the oldest points", () => {
    let history: DelayPoint[] = [];
    for (let tick = 0; tick < 2000; tick += 5) history = addPoint(history, point(tick));
    expect(history).toHaveLength(240);
    expect(history.at(-1)!.tick).toBe(1995);
  });
});
```

**`frontend/src/store/simStore.ts`** (create or replace the whole file with this)

```ts
import { useSyncExternalStore } from "react";
import type { JunctionState, Snapshot } from "../types/simulation";
import { addPoint, type DelayPoint } from "../utils/history";

export interface Frames {
  previous: Snapshot | null;
  current: Snapshot | null;
  receivedAt: number;
  intervalMs: number;
}

/** The 3D scene reads this every frame without re-rendering React. */
export const frames: Frames = { previous: null, current: null, receivedAt: 0, intervalMs: 1000 };

let latest: Snapshot | null = null;
let history: DelayPoint[] = [];
let historyRun = "";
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
  if (snapshot.run_id !== historyRun) {
    historyRun = snapshot.run_id;
    history = [];
  }
  history = addPoint(history, {
    tick: snapshot.tick,
    adaptive: snapshot.metrics.adaptive.mean_delay_s,
    fixed: snapshot.metrics.fixed.mean_delay_s,
  });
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

export function useDelayHistory(): DelayPoint[] {
  return useSyncExternalStore(subscribe, () => history);
}
```

**`frontend/src/components/hud/DelayChart.tsx`** (create or replace the whole file with this)

```tsx
import { useDelayHistory } from "../../store/simStore";

const WIDTH = 300;
const HEIGHT = 90;

/** Average delay of both controllers over time, on one shared scale. */
export default function DelayChart() {
  const history = useDelayHistory();
  if (history.length < 2) return <p className="verdict">The delay chart appears after a few seconds.</p>;

  const first = history[0].tick;
  const span = history.at(-1)!.tick - first;
  const top = Math.ceil(Math.max(...history.map((p) => Math.max(p.adaptive, p.fixed)), 1) / 10) * 10;
  const line = (key: "adaptive" | "fixed") =>
    history
      .map((p) => `${((p.tick - first) / span) * WIDTH},${HEIGHT - (p[key] / top) * HEIGHT}`)
      .join(" ");

  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Average delay over time">
        <line x1="0" x2={WIDTH} y1={HEIGHT / 2} y2={HEIGHT / 2} />
        <polyline className="fixed" points={line("fixed")} />
        <polyline className="adaptive" points={line("adaptive")} />
      </svg>
      <figcaption>
        <span>tick {first}</span>
        <span>top of chart {top} s</span>
        <span>tick {history.at(-1)!.tick}</span>
      </figcaption>
    </figure>
  );
}
```

**`frontend/src/components/hud/DecisionPanel.tsx`** (create or replace the whole file with this)

```tsx
import { useState } from "react";
import { useSignals } from "../../store/simStore";
import type { Phase } from "../../types/simulation";

const PHASES: Record<Phase, string> = {
  EW_TL: "East-West straight/left",
  EW_R: "East-West right turn",
  NS_TL: "North-South straight/left",
  NS_R: "North-South right turn",
};

/** Why the light that is showing was kept. */
const HOLDING: Record<string, string> = {
  MIN_GREEN: "Holding: every green lasts at least 10 s",
  MAX_PRESSURE: "Decided by pressure",
  MAX_GREEN: "The last green reached its 60 s limit",
  STARVATION: "A phase had waited more than 120 s",
  EMERGENCY: "Cleared for an ambulance",
  NO_DEMAND: "No vehicle is able to move",
  SCHEDULE: "Fixed timer: follows the clock, not the traffic",
};

/** Why the light changed, for one entry in the log. */
const BECAUSE: Record<string, string> = {
  MAX_PRESSURE: "highest pressure",
  MAX_GREEN: "60 s limit reached",
  STARVATION: "waited too long",
  EMERGENCY: "ambulance",
};

export default function DecisionPanel({ junction }: { junction: number }) {
  const [open, setOpen] = useState(true);
  const name = `J${junction + 1}`;
  const state = useSignals()?.find((j) => j.id === name);
  if (!state) return null;

  const most = Math.max(...state.phases.map((p) => p.queue), 1);
  const colour = state.signal === "GREEN" ? "green" : state.signal === "YELLOW" ? "yellow" : "red";

  return (
    <div className="decision">
      <button className="decision-title" onClick={() => setOpen(!open)} aria-expanded={open}>
        <b>{name}: why this light?</b>
        <span>{open ? "hide" : "show"}</span>
      </button>
      {open && (
        <>
          <p>
            <i className={`dot ${colour}`} />
            {PHASES[state.phase]} · {state.signal === "ALL_RED" ? "all red" : state.signal.toLowerCase()} {state.elapsed_s} s
          </p>
          <p className="muted">{HOLDING[state.reason] ?? state.reason}</p>

          <table>
            <thead>
              <tr>
                <th>Phase</th>
                <th>Waiting cars</th>
                <th>Pressure</th>
              </tr>
            </thead>
            <tbody>
              {state.phases.map((row) => (
                <tr key={row.phase} className={row.phase === state.phase ? "current" : ""}>
                  <td>{PHASES[row.phase]}</td>
                  <td>
                    <div className="queue">
                      <i style={{ width: `${(row.queue / most) * 100}%` }} />
                      <span>{row.queue}</span>
                    </div>
                  </td>
                  <td>{row.held ? "road ahead full" : (row.pressure ?? "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {state.log.length > 0 && (
            <>
              <p className="muted">
                Pressure is waiting cars minus cars already on the road ahead. The green phase gets a bonus of 10, so the
                light does not flip back and forth.
              </p>
              <ul>
                {state.log.map((entry) => (
                  <li key={entry.tick}>
                    <time>{entry.tick}</time>
                    {PHASES[entry.to_phase]}
                    <em>
                      {BECAUSE[entry.reason] ?? entry.reason} ·{" "}
                      {entry.phases.find((p) => p.phase === entry.to_phase)!.queue} waiting
                    </em>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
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
import DelayChart from "./DelayChart";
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
      <DelayChart />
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

**`frontend/src/App.tsx`** (create or replace the whole file with this)

```tsx
import { useEffect, useState } from "react";
import { fetchNetwork } from "./api";
import DecisionPanel from "./components/hud/DecisionPanel";
import Panel from "./components/hud/Panel";
import type { View } from "./components/scene/CameraRig";
import TrafficScene from "./components/scene/TrafficScene";
import { useTrafficSocket } from "./hooks/useTrafficSocket";
import type { Network, Side, WorldName } from "./types/simulation";

export default function App() {
  const [network, setNetwork] = useState<Network | null>(null);
  const [world, setWorld] = useState<WorldName>("adaptive");
  const [view, setView] = useState<View>({ junction: 4, side: "W", nonce: 0 });
  const connected = useTrafficSocket(world);

  // Retry until the API is up.
  useEffect(() => {
    if (network) return;
    let timer: number | undefined;
    const load = () => {
      fetchNetwork().then(setNetwork).catch(() => (timer = window.setTimeout(load, 2000)));
    };
    load();
    return () => window.clearTimeout(timer);
  }, [network]);

  const look = (junction: number, side: Side) => setView((v) => ({ junction, side, nonce: v.nonce + 1 }));

  return (
    <div className="layout">
      <main>
        {network && <TrafficScene network={network} view={view} />}
        <DecisionPanel junction={view.junction} />
      </main>
      <Panel network={network} view={view} onView={look} world={world} onWorld={setWorld} connected={connected} />
    </div>
  );
}
```

**`frontend/src/styles.css`** (create or replace the whole file with this)

```css
html,
body,
#root {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: #141631;
  color: #ecebff;
  font-family: system-ui, sans-serif;
}

.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(300px, 27vw, 420px);
  height: 100%;
}

main {
  position: relative;
  min-height: 0;
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px;
  overflow-y: auto;
  background: #15142b;
  border-left: 1px solid #34315a;
}

.panel h1 {
  margin: 0 0 6px;
  font-size: 17px;
}

.panel h2 {
  margin: 0 0 6px;
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #a5a0d0;
}

.panel section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.row {
  display: flex;
  gap: 6px;
}

.row > button {
  flex: 1;
}

.panel button,
.badge {
  padding: 8px 10px;
  border: 1px solid #423e70;
  border-radius: 8px;
  background: #201e3d;
  color: inherit;
  font: inherit;
  font-size: 13px;
}

.panel button {
  cursor: pointer;
}

.panel button:hover {
  border-color: #c084fc;
}

.panel button.active,
.panel button.primary {
  background: #7c3aed;
  border-color: #a78bfa;
}

.panel button.small {
  padding: 6px 2px;
  font-size: 11px;
}

.panel button.chaos {
  text-align: left;
}

.chaos em {
  float: right;
  color: #ffb86b;
  font-style: normal;
}

.badge {
  display: inline-block;
  padding: 3px 8px;
  font-size: 12px;
}

.badge.bad {
  border-color: #ef4444;
  color: #fca5a5;
}

.junctions {
  display: grid;
  grid-template-columns: repeat(9, 1fr);
  gap: 4px;
}

.junctions button {
  padding: 6px 0;
  font-size: 11px;
}

.radar {
  flex-shrink: 0;
  align-self: center;
  width: 100%;
  max-width: 270px;
  border: 1px solid #34315a;
  border-radius: 10px;
  cursor: pointer;
}

.bar {
  display: grid;
  grid-template-columns: 90px 1fr 56px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.bar div {
  height: 8px;
  border-radius: 4px;
  background: #2a2850;
}

.bar i {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: #8b8fb5;
  transition: width 0.4s;
}

.bar i.good {
  background: #22e57a;
}

.bar b {
  text-align: right;
}

.verdict {
  margin: 0;
  font-size: 12px;
  color: #a5a0d0;
}

.verdict.good {
  color: #6ee7a8;
}

.verdict.bad {
  color: #ffa8a8;
}

#stats {
  font-size: 11px;
  color: #8a86b5;
}

@media (max-width: 800px) {
  .layout {
    grid-template-columns: 1fr;
    grid-template-rows: 60vh 40vh;
  }
}

.decision {
  position: absolute;
  top: 12px;
  left: 12px;
  width: min(360px, calc(100% - 24px));
  max-height: calc(100% - 24px);
  overflow-y: auto;
  padding: 10px 12px;
  border: 1px solid #423e70;
  border-radius: 10px;
  background: rgba(21, 20, 43, 0.9);
  font-size: 12px;
}

.decision p {
  margin: 6px 0;
}

.decision-title {
  display: flex;
  justify-content: space-between;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.decision-title span,
.muted {
  color: #a5a0d0;
}

.dot {
  display: inline-block;
  width: 9px;
  height: 9px;
  margin-right: 6px;
  border-radius: 50%;
}

.dot.green {
  background: #22e57a;
}

.dot.yellow {
  background: #ffb300;
}

.dot.red {
  background: #ff3b3b;
}

.decision table {
  width: 100%;
  border-collapse: collapse;
}

.decision th {
  font-weight: normal;
  text-align: left;
  color: #a5a0d0;
}

.decision td {
  padding: 3px 6px 3px 0;
}

.decision tr.current td:first-child {
  color: #6ee7a8;
  font-weight: bold;
}

.queue {
  position: relative;
  min-width: 70px;
  height: 16px;
  border-radius: 4px;
  background: #2a2850;
}

.queue i {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: #3b82a8;
}

.queue span {
  position: absolute;
  top: 0;
  left: 6px;
  line-height: 16px;
}

.decision ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.decision li {
  display: grid;
  grid-template-columns: 40px 1fr;
  padding: 4px 0;
  border-top: 1px solid #34315a;
}

.decision time,
.decision em {
  color: #a5a0d0;
  font-style: normal;
}

.decision em {
  grid-column: 2;
}

.chart {
  margin: 0;
}

.chart svg {
  display: block;
  width: 100%;
  height: 90px;
  border-radius: 6px;
  background: #1c1a36;
}

.chart line {
  stroke: #34315a;
}

.chart polyline {
  fill: none;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}

.chart polyline.adaptive {
  stroke: #22e57a;
}

.chart polyline.fixed {
  stroke: #8b8fb5;
}

.chart figcaption {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: #8a86b5;
}
```

Run from `frontend/`:

```powershell
npm test
npm run build
```

Expected: `Test Files  4 passed`, `Tests  13 passed`, and a successful build.

**You run this part.** Rebuild the backend first, or the new panel will crash on the old data:

```powershell
docker compose up -d --build
cd frontend
npm run dev
```

At http://localhost:5173, press Start and 4x speed:

| Check | What you should see |
|---|---|
| Panel | Top left, "J5: why this light?" with four phases and their waiting cars |
| Changes | A new line in the log each time J5 switches, with tick, phase and reason |
| Other junction | Press J1 under Camera; the panel follows |
| Fixed timer | Reason says it follows the clock, pressure shows "-", no log |
| Chart | Two lines under the delay bars, green for Max-Pressure, grey for fixed |
| Hide | "hide" folds the panel to its title |
| Reset | Chart and log start again |

Commit:
```powershell
git add frontend
git commit -m "feat: decision panel and delay chart"
git push
```

## Reading the panel

- A green can stay while another road has more waiting cars. The current phase gets a bonus of 10,
  and every green lasts at least 10 s.
- "road ahead full" means the phase cannot discharge, so it is skipped.
- Log ticks are simulation seconds.

## Part C: prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_5.md. Earlier phase files are finished; do not apply anything from
them. Implement Part B exactly, one step at a time.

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
