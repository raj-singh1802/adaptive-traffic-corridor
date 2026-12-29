# Phase 2: Max-Pressure, spillback guard, ambulance priority, benchmarks

Pure Python, standard library only. No API, database or frontend. The code below has been run: copy it exactly. Where this file differs from `PROJECT_PLAN.md`, this file wins.

## Part A: Steps for you

1. Move Phase 1 out of `Current plan/`, so only one phase file is current:
   ```powershell
   git mv "Current plan/PHASE_1.md" docs/PHASE_1.md
   ```
2. Save `PHASE_2.md` and the updated `PROJECT_PLAN.md` in `Current plan/`, then commit:
   ```powershell
   git add "Current plan" docs/PHASE_1.md
   git commit -m "docs: add phase 2 spec"
   git push
   ```
3. Start a new opencode session with the **Plan** agent and paste the prompt in Part D.
4. Switch to **Build**, approve step 1, and go one step at a time.
5. After each step, run that step's commit commands from Part B.

## Part B: Implementation steps

### Step 1: Config and signal override

**`backend/app/core/config.py`** (apply exactly this change)

```diff
--- a/backend/app/core/config.py
+++ b/backend/app/core/config.py
@@ -21,3 +21,10 @@
     gridlock_after_s: int = 60
     fixed_greens: tuple[int, ...] = (30, 10, 30, 10)
     fixed_offsets: tuple[int, ...] = (0, 21, 42)
+    decision_interval_s: int = 5
+    min_green_s: int = 10
+    max_green_s: int = 40
+    max_wait_s: int = 90
+    preempt_timeout_s: int = 60
+    spillback_guard: bool = True
+    rush_rate: float = 0.22
```

**`backend/app/simulation/signal_fsm.py`** (apply exactly this change)

```diff
--- a/backend/app/simulation/signal_fsm.py
+++ b/backend/app/simulation/signal_fsm.py
@@ -8,7 +8,9 @@
     pending: str | None = None
     elapsed: int = -1
 
-    def step(self, requested):
+    def step(self, requested, override=False):
+        if override and self.state != "GREEN":
+            self.pending = requested
         if self.state == "GREEN":
             if requested != self.phase:
                 self.state = "YELLOW"
```

**`backend/tests/test_signal_fsm.py`** (apply exactly this change)

```diff
--- a/backend/tests/test_signal_fsm.py
+++ b/backend/tests/test_signal_fsm.py
@@ -53,3 +53,13 @@
     assert signal.state == "GREEN"
     assert signal.phase == "EW_R"
     assert signal.pending is None
+
+
+def test_override_replaces_the_pending_phase_during_clearance():
+    signal = Signal()
+    signal.step("EW_R")
+    signal.step("NS_TL", override=True)
+    for _ in range(4):
+        signal.step("NS_TL")
+    assert signal.state == "GREEN"
+    assert signal.phase == "NS_TL"
```

Run from `backend/`: `..\venv\Scripts\python.exe -m pytest tests/test_signal_fsm.py -v`

Commit from the project root:

```powershell
git add backend/app/core/config.py backend/app/simulation/signal_fsm.py backend/tests/test_signal_fsm.py
git status
git commit -m "feat: add phase 2 config and signal override"
git push
```

### Step 2: Max-Pressure, spillback guard, preemption

**`backend/app/simulation/preemption.py`** (replace the whole file with this)

```python
class Preemption:
    def __init__(self, cfg):
        self.cfg = cfg
        self.first_seen = {}

    def requests(self, world, junction, t):
        found = []
        for phase, lane_ids in junction.phases.items():
            for lane_id in lane_ids:
                lane = world.network.lanes[lane_id]
                for v in list(lane.queue) + lane.moving + list(lane.backlog):
                    if v.type != "ambulance":
                        continue
                    since = self.first_seen.setdefault((junction.id, v.id), t)
                    if t - since < self.cfg.preempt_timeout_s:
                        found.append((since, -v.id, phase))
        return [p for _, _, p in sorted(found)]
```

**`backend/app/simulation/max_pressure.py`** (replace the whole file with this)

```python
from app.simulation.preemption import Preemption

_LEFT = {"E": "N", "N": "W", "W": "S", "S": "E"}
_RIGHT = {v: k for k, v in _LEFT.items()}
_OPP = {"N": "S", "S": "N", "E": "W", "W": "E"}


class MaxPressure:
    def __init__(self, cfg):
        self.cfg = cfg
        self.override = False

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

    def requested_phase(self, junction, signal, t):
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
            return requests[0]
        if signal.state != "GREEN":
            return current
        if signal.green_ticks < cfg.min_green_s:
            return current
        others = [p for p in junction.phases if p != current and demand[p]]
        overdue = [p for p in others if t - self.waiting_since[(junction.id, p)] >= cfg.max_wait_s]
        if overdue:
            return min(overdue, key=lambda p: self.waiting_since[(junction.id, p)])
        if others and signal.green_ticks >= cfg.max_green_s:
            return max(others, key=lambda p: self._pressure(junction, p))
        if t % cfg.decision_interval_s:
            return current
        candidates = [p for p in junction.phases if demand[p]]
        if not candidates:
            return current
        return max(candidates, key=lambda p: (self._pressure(junction, p), p == current))
```

**`backend/app/simulation/engine.py`** (apply exactly this change)

```diff
--- a/backend/app/simulation/engine.py
+++ b/backend/app/simulation/engine.py
@@ -16,6 +16,21 @@
         self.finished = 0
         self.events = []
         self.metrics = Metrics(cfg, self.events)
+        self.blocks = []
+        self.ambulance_delays = []
+        self._next_ambulance_id = -1
+        if hasattr(controller, "attach"):
+            controller.attach(self)
+
+    def block_junction(self, junction_id, side, until):
+        self.blocks.append((junction_id, side, until))
+
+    def add_ambulance(self, t, route):
+        vehicle = Vehicle(id=self._next_ambulance_id, route=route, spawn_t=t, type="ambulance")
+        self._next_ambulance_id -= 1
+        self.network.lanes[route[0]].backlog.append(vehicle)
+        self.metrics.record_arrivals(1)
+        return vehicle.id
 
     def summary(self):
         return self.metrics.summary(self.network, self.finished)
@@ -48,14 +63,17 @@
 
         for junction_id, junction in junctions.items():
             signal = self.signals[junction_id]
-            signal.step(self.controller.requested_phase(junction, signal, t))
+            requested = self.controller.requested_phase(junction, signal, t)
+            override = getattr(self.controller, "override", False)
+            signal.step(requested, override)
 
         for lane in lanes.values():
             junction = junctions[lane.junction_id]
             signal = self.signals[lane.junction_id]
             is_green = signal.state == "GREEN" and lane.id in junction.phases[signal.phase]
 
-            if not is_green or not lane.queue:
+            held = any(j == lane.junction_id and s == lane.side and t < until for j, s, until in self.blocks)
+            if not is_green or not lane.queue or held:
                 lane.credit = 0.0
                 continue
 
@@ -67,6 +85,9 @@
             if head.route_index == len(head.route) - 1:
                 lane.queue.popleft()
                 self.finished += 1
+                if head.type == "ambulance":
+                    free = sum(math.ceil(lanes[i].length_m / self.cfg.speed_mps) for i in head.route)
+                    self.ambulance_delays.append(t - head.spawn_t + 1 - free)
                 lane.credit -= 1.0
             else:
                 next_lane = lanes[head.route[head.route_index + 1]]
```

**`backend/tests/test_max_pressure.py`** (replace the whole file with this)

```python
from app.core.config import Config
from app.simulation.domain import Vehicle
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure


def _setup():
    controller = MaxPressure(Config())
    world = World(Config(), controller)
    return world, controller, world.network.junctions["J1"], world.signals["J1"]


def _fill(world, lane_id, count, route=None):
    for index in range(count):
        world.network.lanes[lane_id].queue.append(
            Vehicle(id=1000 + index, route=route or (lane_id,), spawn_t=0))


def test_pressure_is_saturation_times_queue_minus_downstream():
    world, controller, junction, _ = _setup()
    _fill(world, "W1_J1_TL", 6)
    assert controller._pressure(junction, "EW_TL") == 3.0
    _fill(world, "J1_J2_TL", 10)
    expected = round(0.5 * (6 - (0.70 / 0.85) * 0.85 * 10), 6)
    assert controller._pressure(junction, "EW_TL") == expected


def test_highest_pressure_wins_on_a_decision_tick_after_min_green():
    world, controller, junction, signal = _setup()
    _fill(world, "N1_J1_TL", 8)
    _fill(world, "W1_J1_TL", 2)
    signal.elapsed = 9
    assert controller.requested_phase(junction, signal, 11) == "EW_TL"
    assert controller.requested_phase(junction, signal, 15) == "NS_TL"


def test_min_green_holds():
    world, controller, junction, signal = _setup()
    _fill(world, "N1_J1_TL", 8)
    signal.elapsed = 8
    assert controller.requested_phase(junction, signal, 15) == "EW_TL"


def test_max_green_forces_a_switch():
    world, controller, junction, signal = _setup()
    _fill(world, "W1_J1_TL", 15)
    _fill(world, "N1_J1_TL", 1)
    signal.elapsed = 39
    assert controller.requested_phase(junction, signal, 41) == "NS_TL"


def test_tie_keeps_current_phase():
    world, controller, junction, signal = _setup()
    _fill(world, "W1_J1_TL", 4)
    _fill(world, "N1_J1_TL", 4)
    signal.phase = "NS_TL"
    signal.elapsed = 9
    assert controller.requested_phase(junction, signal, 15) == "NS_TL"
```

**`backend/tests/test_spillback.py`** (replace the whole file with this)

```python
from dataclasses import replace

from app.core.config import Config
from app.simulation.domain import Vehicle
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure


def _eligible(cfg):
    controller = MaxPressure(cfg)
    world = World(cfg, controller)
    lane = world.network.lanes["W1_J1_TL"]
    lane.queue.append(Vehicle(id=1, route=("W1_J1_TL", "J1_J2_TL"), spawn_t=0))
    world.network.lanes["J1_J2_TL"].blocked = True
    return controller._eligible(world.network.junctions["J1"], "EW_TL")


def test_lane_headed_into_a_blocked_lane_is_not_eligible():
    assert _eligible(Config()) == []


def test_guard_can_be_switched_off():
    assert _eligible(replace(Config(), spillback_guard=False)) == ["W1_J1_TL"]
```

Run from `backend/`: `..\venv\Scripts\python.exe -m pytest tests/test_max_pressure.py tests/test_spillback.py tests/test_engine.py -v`

Commit from the project root:

```powershell
git add backend/app/simulation/preemption.py backend/app/simulation/max_pressure.py backend/app/simulation/engine.py backend/tests/test_max_pressure.py backend/tests/test_spillback.py
git status
git commit -m "feat: add max-pressure control with spillback guard"
git push
```

### Step 3: Rush hour, ambulance, starvation and safety tests

**`backend/app/simulation/spawner.py`** (apply exactly this change)

```diff
--- a/backend/app/simulation/spawner.py
+++ b/backend/app/simulation/spawner.py
@@ -21,7 +21,8 @@
 
 
 class Spawner:
-    def __init__(self, cfg, seed):
+    def __init__(self, cfg, seed, rush=None):
+        self.rush = rush
         self.cfg = cfg
         self.rng = random.Random(seed)
         self.next_id = 1
@@ -72,7 +73,10 @@
 
         for entry, row, col, heading in _ENTRIES:
             u = self.rng.random()
-            if u < self.cfg.arrival_rate:
+            rate = self.cfg.arrival_rate
+            if self.rush and entry.startswith("W") and self.rush[0] <= t < self.rush[1]:
+                rate = self.cfg.rush_rate
+            if u < rate:
                 route = self._draw_route(entry, row, col, heading)
                 arrivals.append((self.next_id, route))
                 self.next_id += 1
```

**`backend/tests/test_preemption.py`** (replace the whole file with this)

```python
from app.core.config import Config
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner

ROUTE = ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")


def test_ambulance_phase_is_green_within_6_ticks():
    for start in range(100, 160):
        world = World(Config(), MaxPressure(Config()))
        spawner = Spawner(Config(), 42)
        for t in range(start):
            world.step(t, spawner.step(t))
        world.add_ambulance(start, ROUTE)
        green_at = None
        for t in range(start, start + 6):
            world.step(t, spawner.step(t))
            signal = world.signals["J4"]
            if signal.state == "GREEN" and signal.phase == "EW_TL":
                green_at = t
                break
        assert green_at is not None, start


def test_ambulance_finishes_and_delay_is_recorded():
    world = World(Config(), MaxPressure(Config()))
    world.add_ambulance(0, ROUTE)
    for t in range(100):
        world.step(t, [])
    assert len(world.ambulance_delays) == 1
    assert world.summary()["generated"] == world.summary()["finished"] == 1


def test_request_times_out():
    controller = MaxPressure(Config())
    world = World(Config(), controller)
    junction = world.network.junctions["J4"]
    world.add_ambulance(0, ROUTE)
    assert controller.preemption.requests(world, junction, 0) == ["EW_TL"]
    assert controller.preemption.requests(world, junction, 60) == []


def test_oldest_request_is_first():
    controller = MaxPressure(Config())
    world = World(Config(), controller)
    junction = world.network.junctions["J4"]
    world.add_ambulance(0, ROUTE)
    controller.preemption.requests(world, junction, 0)
    world.add_ambulance(1, ("N1_J1_TL", "J1_J4_TL", "J4_J7_TL"))
    world.network.lanes["J1_J4_TL"].moving.append(world.network.lanes["N1_J1_TL"].backlog.pop())
    assert controller.preemption.requests(world, junction, 1) == ["EW_TL", "NS_TL"]
```

**`backend/tests/test_starvation.py`** (replace the whole file with this)

```python
from app.core.config import Config
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner


def test_no_phase_waits_longer_than_150_ticks():
    cfg = Config()
    controller = MaxPressure(cfg)
    world = World(cfg, controller)
    spawner = Spawner(cfg, 42, rush=(0, 3000))
    longest = 0
    for t in range(3000):
        world.step(t, spawner.step(t))
        for since in controller.waiting_since.values():
            longest = max(longest, t - since)
    assert longest <= 150
```

**`backend/tests/test_safety.py`** (apply exactly this change)

```diff
--- a/backend/tests/test_safety.py
+++ b/backend/tests/test_safety.py
@@ -1,6 +1,7 @@
 from app.core.config import Config
 from app.simulation.engine import World
 from app.simulation.fixed_timer import FixedTimer
+from app.simulation.max_pressure import MaxPressure
 from app.simulation.spawner import Spawner
 
 
@@ -54,3 +55,23 @@
                 junction = world.network.junctions[lane.junction_id]
                 assert signal.state == "GREEN"
                 assert lane_id in junction.phases[signal.phase]
+
+
+def test_max_pressure_with_ambulances_only_discharges_on_green():
+    cfg = Config()
+    world = World(cfg, MaxPressure(cfg))
+    spawner = Spawner(cfg, seed=42)
+    route = ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")
+    for t in range(2000):
+        if t % 100 == 50:
+            world.add_ambulance(t, route)
+        before = {i: {v.id for v in lane.queue} | {v.id for v in lane.moving}
+                  for i, lane in world.network.lanes.items()}
+        world.step(t, spawner.step(t))
+        for lane_id, lane in world.network.lanes.items():
+            now = {v.id for v in lane.queue} | {v.id for v in lane.moving}
+            assert lane.occupancy_count <= lane.capacity
+            if before[lane_id] - now:
+                signal = world.signals[lane.junction_id]
+                assert signal.state == "GREEN"
+                assert lane_id in world.network.junctions[lane.junction_id].phases[signal.phase]
```

Run from `backend/`: `..\venv\Scripts\python.exe -m pytest tests/test_preemption.py tests/test_starvation.py tests/test_safety.py -v`

Commit from the project root:

```powershell
git add backend/app/simulation/spawner.py backend/tests/test_preemption.py backend/tests/test_starvation.py backend/tests/test_safety.py
git status
git commit -m "feat: add rush hour and ambulance priority tests"
git push
```

### Step 4: Console runner

**`backend/scripts/run_console.py`** (replace the whole file with this)

```python
import argparse
import json

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--ticks", type=int, default=3600)
    parser.add_argument("--controller", choices=("fixed", "max_pressure"), default="fixed")
    args = parser.parse_args()

    cfg = Config()
    controller = FixedTimer(cfg) if args.controller == "fixed" else MaxPressure(cfg)
    world = World(cfg, controller)
    spawner = Spawner(cfg, args.seed)

    for t in range(args.ticks):
        world.step(t, spawner.step(t))

    print(json.dumps(world.summary()))


if __name__ == "__main__":
    main()
```

Run from `backend/` and compare with C1:

```powershell
..\venv\Scripts\python.exe -m scripts.run_console --seed 42 --ticks 600 --controller max_pressure
..\venv\Scripts\python.exe -m scripts.run_console --seed 42 --ticks 3600 --controller max_pressure
..\venv\Scripts\python.exe -m scripts.run_console --seed 42 --ticks 3600
```

Commit from the project root:

```powershell
git add backend/scripts/run_console.py
git status
git commit -m "feat: select controller in console runner"
git push
```

### Step 5: Benchmark

**`backend/scripts/benchmark.py`** (replace the whole file with this)

```python
import statistics
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from pathlib import Path

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner

WARMUP, TOTAL, SEEDS = 300, 3900, range(1, 31)
SCENARIOS = ("normal", "rush", "block", "ambulance")
CONTROLLERS = ("fixed", "max_pressure", "no_guard")
AMBULANCE_ROUTE = ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")


def run(job):
    scenario, name, seed = job
    cfg = Config()
    if name == "no_guard":
        cfg = replace(cfg, spillback_guard=False)
    controller = FixedTimer(cfg) if name == "fixed" else MaxPressure(cfg)
    world = World(cfg, controller)
    spawner = Spawner(cfg, seed, rush=(WARMUP, TOTAL) if scenario == "rush" else None)
    for t in range(TOTAL):
        if t == WARMUP:
            base = (world.metrics.total_stopped_s, world.metrics.generated,
                    world.finished, world.metrics.blocked_lane_seconds)
        if scenario == "block" and t == 1000:
            world.block_junction("J5", "W", 1300)
        if scenario == "ambulance" and t >= 600 and t % 300 == 0:
            world.add_ambulance(t, AMBULANCE_ROUTE)
        world.step(t, spawner.step(t))
    metrics = world.metrics
    amb = world.ambulance_delays
    return {
        "delay": (metrics.total_stopped_s - base[0]) / (metrics.generated - base[1]),
        "finished": world.finished - base[2],
        "blocked": metrics.blocked_lane_seconds - base[3],
        "gridlock": metrics.gridlock_count,
        "ambulance": statistics.mean(amb) if amb else 0,
    }


def main():
    lines = [
        "# Benchmarks",
        "",
        "30 seeds, 300 s warm-up, 3600 s measured. Values are means per run.",
        "",
        "| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) |",
        "|---|---|---|---|---|---|---|",
    ]
    diffs = []
    with ProcessPoolExecutor() as pool:
        for scenario in SCENARIOS:
            results = {}
            for name in CONTROLLERS:
                runs = list(pool.map(run, [(scenario, name, seed) for seed in SEEDS]))
                results[name] = runs
                mean = {key: statistics.mean(r[key] for r in runs) for key in runs[0]}
                lines.append(
                    f"| {scenario} | {name} | {mean['delay']:.2f} | {mean['finished']:.1f} | "
                    f"{mean['blocked']:.1f} | {mean['gridlock']:.2f} | {mean['ambulance']:.2f} |"
                )
            d = [a["delay"] - b["delay"] for a, b in zip(results["max_pressure"], results["fixed"])]
            half = 2.045 * statistics.stdev(d) / len(d) ** 0.5
            diffs.append(f"- {scenario}: {statistics.mean(d):+.2f} s +/- {half:.2f}")
    lines += ["", "## Delay difference, max_pressure minus fixed (95% CI)", ""] + diffs
    text = "\n".join(lines) + "\n"
    out = Path(__file__).resolve().parents[2] / "docs" / "benchmarks.md"
    out.parent.mkdir(exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
```

Run from `backend/` (takes a few minutes), then compare `docs/benchmarks.md` with C2:

```powershell
..\venv\Scripts\python.exe -m scripts.benchmark
..\venv\Scripts\python.exe -m pytest -v
```

The full suite must show 32 passed.

Commit from the project root:

```powershell
git add backend/scripts/benchmark.py docs/benchmarks.md
git status
git commit -m "feat: add benchmark and first results"
git push
```

## Part C: Expected results

### C1. `run_console --seed 42`

| Key | max_pressure 600 | max_pressure 3600 | fixed 3600 |
|---|---|---|---|
| generated | 881 | 5253 | 5253 |
| finished | 673 | 5027 | 4999 |
| in_network | 208 | 226 | 254 |
| backlog | 0 | 0 | 0 |
| mean_delay_s | 62.74 | 79.17 | 97.16 |
| max_queue | 11 | 13 | 16 |
| blocked_lane_seconds | 0 | 0 | 0 |
| gridlock_count | 0 | 0 | 0 |

### C2. Benchmark

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) |
|---|---|---|---|---|---|---|
| normal | fixed | 102.02 | 5187.0 | 54.3 | 0.00 | 0.00 |
| normal | max_pressure | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| normal | no_guard | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| rush | fixed | 210.97 | 5840.6 | 10080.6 | 0.00 | 0.00 |
| rush | max_pressure | 212.34 | 5796.1 | 11933.9 | 0.00 | 0.00 |
| rush | no_guard | 216.64 | 5773.1 | 13023.0 | 0.00 | 0.00 |
| block | fixed | 105.61 | 5187.0 | 398.3 | 0.00 | 0.00 |
| block | max_pressure | 88.96 | 5174.8 | 269.7 | 0.00 | 0.00 |
| block | no_guard | 88.73 | 5175.1 | 287.1 | 0.00 | 0.00 |
| ambulance | fixed | 101.89 | 5198.0 | 55.9 | 0.00 | 21.35 |
| ambulance | max_pressure | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |
| ambulance | no_guard | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |

Delay difference, max_pressure minus fixed (95% CI)

- normal: -19.31 s +/- 0.65
- rush: +1.37 s +/- 4.00
- block: -16.65 s +/- 0.77
- ambulance: -17.68 s +/- 0.69

## Part D: Prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_2.md.

Task: implement Phase 2 exactly as written in PHASE_2.md, Part B.

Strict constraints:
- Copy the given code and diffs exactly. No own design, renaming, reformatting,
  comments, improvements or refactors.
- Touch only the files named in the current step. No new dependencies.
- Do one step at a time, run its checks, then stop and wait for me.
- If you hit ANY issue (diff does not apply, error, failed test, or a number
  differing from Part C), STOP. Do not fix it. Report the problem, exact output,
  file and line, likely cause and up to two options, then ask and wait.
- Never edit tests or expected values to force a pass. No git commands that
  change the repository.

First reply with your plan and any questions. Write no files until I say "Approved".

At every stop, end with:
1. Files created
2. Files modified (what and why)
3. Commands run and real output
4. Test results
5. Results next to the Part C values
6. Deviations from PHASE_2.md (or "None")
7. Open questions
```
