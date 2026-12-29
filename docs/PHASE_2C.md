# Phase 2C: Improve Max-Pressure in heavy traffic

Two problems were found with tuning seeds 101-110: the controller switched phases too readily, and the 90 s starvation rule forced short greens in heavy traffic. The fix is a switch margin (keep the current phase unless another beats it by the margin), `max_wait_s` 120 and `max_green_s` 60. Fixed-timer numbers do not change.

## Part A: Steps for you

1. Keep one phase file in `Current plan/`: move `PHASE_2B.md` to `docs/`, save this file as `Current plan/PHASE_2C.md`, and replace `PROJECT_PLAN.md`.
2. Commit, then start a new opencode session in Plan mode with the prompt in Part D.

```powershell
Move-Item "Current plan\PHASE_2B.md" docs\PHASE_2B.md
git add -A "Current plan" docs/PHASE_2B.md
git commit -m "docs: add phase 2c spec"
git push
```

## Part B: Implementation steps

### Step 1: Switch margin and tests

**`backend/app/core/config.py`** (apply exactly this change)

```diff
--- a/backend/app/core/config.py
+++ b/backend/app/core/config.py
@@ -24,8 +24,9 @@
     fixed_row_offsets: tuple[int, ...] = (0, 0, 0)
     decision_interval_s: int = 5
     min_green_s: int = 10
-    max_green_s: int = 40
-    max_wait_s: int = 90
+    max_green_s: int = 60
+    max_wait_s: int = 120
     preempt_timeout_s: int = 60
     spillback_guard: bool = True
     rush_rate: float = 0.22
+    switch_margin: float = 10.0
```

**`backend/app/simulation/max_pressure.py`** (apply exactly this change)

```diff
--- a/backend/app/simulation/max_pressure.py
+++ b/backend/app/simulation/max_pressure.py
@@ -92,4 +92,9 @@
         candidates = [p for p in junction.phases if demand[p]]
         if not candidates:
             return current
-        return max(candidates, key=lambda p: (self._pressure(junction, p), p == current))
+
+        def score(phase):
+            margin = cfg.switch_margin if phase == current else 0.0
+            return self._pressure(junction, phase) + margin, phase == current
+
+        return max(candidates, key=score)
```

**`backend/tests/test_max_pressure.py`** (apply exactly this change)

```diff
--- a/backend/tests/test_max_pressure.py
+++ b/backend/tests/test_max_pressure.py
@@ -1,12 +1,15 @@
+from dataclasses import replace
+
 from app.core.config import Config
 from app.simulation.domain import Vehicle
 from app.simulation.engine import World
 from app.simulation.max_pressure import MaxPressure
 
 
-def _setup():
-    controller = MaxPressure(Config())
-    world = World(Config(), controller)
+def _setup(margin=0.0):
+    cfg = replace(Config(), switch_margin=margin)
+    controller = MaxPressure(cfg)
+    world = World(cfg, controller)
     return world, controller, world.network.junctions["J1"], world.signals["J1"]
 
 
@@ -45,7 +48,7 @@
     world, controller, junction, signal = _setup()
     _fill(world, "W1_J1_TL", 15)
     _fill(world, "N1_J1_TL", 1)
-    signal.elapsed = 39
+    signal.elapsed = 59
     assert controller.requested_phase(junction, signal, 41) == "NS_TL"
 
 
@@ -56,3 +59,13 @@
     signal.phase = "NS_TL"
     signal.elapsed = 9
     assert controller.requested_phase(junction, signal, 15) == "NS_TL"
+
+
+def test_switch_margin_keeps_current_phase_unless_clearly_beaten():
+    world, controller, junction, signal = _setup(margin=3.0)
+    _fill(world, "W1_J1_TL", 2)
+    _fill(world, "N1_J1_TL", 8)
+    signal.elapsed = 9
+    assert controller.requested_phase(junction, signal, 15) == "EW_TL"
+    _fill(world, "N1_J1_TL", 2)
+    assert controller.requested_phase(junction, signal, 20) == "NS_TL"
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m pytest -v
..\venv\Scripts\python.exe -m scripts.run_console --seed 42 --ticks 600 --controller max_pressure
..\venv\Scripts\python.exe -m scripts.run_console --seed 42 --ticks 3600 --controller max_pressure
..\venv\Scripts\python.exe -m scripts.run_console --seed 42
```

Expected: 33 passed, and:

| Run | finished | mean_delay_s | max_queue |
|---|---|---|---|
| max_pressure, 600 | 686 | 56.47 | 11 |
| max_pressure, 3600 | 5061 | 69.94 | 15 |
| fixed, 3600 | 4999 | 97.16 | 16 |

```powershell
git add backend/app/core/config.py backend/app/simulation/max_pressure.py backend/tests/test_max_pressure.py
git commit -m "feat: add switch margin to max-pressure control"
git push
```

### Step 2: Tuning script

**`backend/scripts/tune_max_pressure.py`** (replace the whole file with this)

```python
import itertools
import statistics
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner

WARMUP, TOTAL = 300, 3900
SEEDS = range(101, 111)
MARGINS = (0.0, 3.0, 5.0, 6.0, 8.0, 10.0, 12.0, 15.0)
MAX_WAITS = (90, 110, 115, 120)
MAX_GREENS = (40, 60)
WAIT_LIMIT = 148


def run(job):
    scenario, setting, seed = job
    margin, max_wait, max_green = setting
    cfg = replace(Config(), switch_margin=margin, max_wait_s=max_wait, max_green_s=max_green)
    controller = MaxPressure(cfg)
    world = World(cfg, controller)
    spawner = Spawner(cfg, seed, rush=(WARMUP, TOTAL) if scenario == "rush" else None)
    longest = 0
    for t in range(TOTAL):
        if t == WARMUP:
            stopped, generated = world.metrics.total_stopped_s, world.metrics.generated
        world.step(t, spawner.step(t))
        for since in controller.waiting_since.values():
            longest = max(longest, t - since)
    delay = (world.metrics.total_stopped_s - stopped) / (world.metrics.generated - generated)
    return delay, longest


def main():
    results = []
    with ProcessPoolExecutor() as pool:
        for setting in itertools.product(MARGINS, MAX_WAITS, MAX_GREENS):
            delays, longest = {}, 0
            for scenario in ("normal", "rush"):
                runs = list(pool.map(run, [(scenario, setting, seed) for seed in SEEDS]))
                delays[scenario] = statistics.mean(r[0] for r in runs)
                longest = max(longest, max(r[1] for r in runs))
            score = (delays["normal"] + delays["rush"]) / 2
            results.append((score, setting, delays["normal"], delays["rush"], longest))

    allowed = sorted(r for r in results if r[4] <= WAIT_LIMIT)
    print(f"best settings with longest wait <= {WAIT_LIMIT} s (margin, max_wait, max_green)")
    for score, setting, normal, rush, longest in allowed[:5]:
        print(f"  {setting} normal={normal:.2f} rush={rush:.2f} longest_wait={longest}")


if __name__ == "__main__":
    main()
```

Run it yourself from `backend/` (about 5 minutes on a 2-core machine):

```powershell
..\venv\Scripts\python.exe -m scripts.tune_max_pressure
```

Expected output:

```text
best settings with longest wait <= 148 s (margin, max_wait, max_green)
  (10.0, 120, 60) normal=73.44 rush=109.11 longest_wait=146
  (6.0, 115, 60) normal=73.20 rush=111.33 longest_wait=148
  (6.0, 115, 40) normal=73.54 rush=111.04 longest_wait=144
  (8.0, 115, 60) normal=73.88 rush=111.30 longest_wait=146
  (5.0, 115, 40) normal=72.90 rush=112.74 longest_wait=148
```

```powershell
git add backend/scripts/tune_max_pressure.py
git commit -m "feat: add max-pressure tuning search"
git push
```

### Step 3: Benchmark on the original and fresh seeds

**`backend/scripts/benchmark.py`** (replace the whole file with this)

```python
import argparse
import statistics
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from pathlib import Path

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner

WARMUP, TOTAL, SEED_COUNT = 300, 3900, 30
SCENARIOS = ("normal", "rush", "block", "ambulance")
CONTROLLERS = ("fixed_start", "fixed_tuned", "max_pressure", "no_guard")
# Found by scripts/tune_fixed.py on seeds 101-110: (greens, column offset, row offset).
TUNED_PLANS = {
    "normal": ((20, 10, 20, 10), 21, 21),
    "rush": ((50, 10, 35, 10), 14, 19),
}
AMBULANCE_ROUTE = ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")


def run(job):
    scenario, name, seed = job
    cfg = Config()
    if name == "no_guard":
        cfg = replace(cfg, spillback_guard=False)
    if name == "fixed_tuned":
        greens, dx, dy = TUNED_PLANS["rush" if scenario == "rush" else "normal"]
        cfg = replace(cfg, fixed_greens=greens,
                      fixed_offsets=(0, dx, 2 * dx), fixed_row_offsets=(0, dy, 2 * dy))
    controller = FixedTimer(cfg) if name.startswith("fixed") else MaxPressure(cfg)
    world = World(cfg, controller)
    longest = 0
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
        for since in getattr(controller, "waiting_since", {}).values():
            longest = max(longest, t - since)
    metrics = world.metrics
    amb = world.ambulance_delays
    return {
        "delay": (metrics.total_stopped_s - base[0]) / (metrics.generated - base[1]),
        "finished": world.finished - base[2],
        "blocked": metrics.blocked_lane_seconds - base[3],
        "gridlock": metrics.gridlock_count,
        "ambulance": statistics.mean(amb) if amb else 0,
        "longest_wait": longest,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--first-seed", type=int, default=1)
    args = parser.parse_args()
    seeds = range(args.first_seed, args.first_seed + SEED_COUNT)
    lines = [
        "# Benchmarks",
        "",
        f"Seeds {seeds[0]}-{seeds[-1]}, 300 s warm-up, 3600 s measured. Values are means per run "
        "except longest wait, which is the worst seen.",
        "",
        "- fixed_start: the untuned starting plan.",
        "- fixed_tuned: plan from scripts/tune_fixed.py (one for rush hour, one for all other scenarios).",
        "- max_pressure and no_guard: setting chosen by scripts/tune_max_pressure.py on seeds 101-110.",
        "",
        "| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) | Longest wait (s) |",
        "|---|---|---|---|---|---|---|---|",
    ]
    diffs = []
    with ProcessPoolExecutor() as pool:
        for scenario in SCENARIOS:
            results = {}
            for name in CONTROLLERS:
                runs = list(pool.map(run, [(scenario, name, seed) for seed in seeds]))
                results[name] = runs
                mean = {key: statistics.mean(r[key] for r in runs) for key in runs[0]}
                worst = max(r["longest_wait"] for r in runs)
                wait = "-" if name.startswith("fixed") else str(worst)
                lines.append(
                    f"| {scenario} | {name} | {mean['delay']:.2f} | {mean['finished']:.1f} | "
                    f"{mean['blocked']:.1f} | {mean['gridlock']:.2f} | {mean['ambulance']:.2f} | {wait} |"
                )
            d = [a["delay"] - b["delay"] for a, b in zip(results["max_pressure"], results["fixed_tuned"])]
            half = 2.045 * statistics.stdev(d) / len(d) ** 0.5
            diffs.append(f"- {scenario}: {statistics.mean(d):+.2f} s +/- {half:.2f}")
    lines += ["", "## Delay difference, max_pressure minus fixed_tuned (95% CI)", ""] + diffs
    text = "\n".join(lines) + "\n"
    name = "benchmarks.md" if args.first_seed == 1 else f"benchmarks_seeds_{args.first_seed}.md"
    out = Path(__file__).resolve().parents[2] / "docs" / name
    out.parent.mkdir(exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m scripts.benchmark
..\venv\Scripts\python.exe -m scripts.benchmark --first-seed 201
```

```powershell
git add backend/scripts/benchmark.py docs/benchmarks.md docs/benchmarks_seeds_201.md
git commit -m "feat: benchmark tuned max-pressure on two seed sets"
git push
```

## Part C: Expected benchmarks

### Seeds 1-30

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) | Longest wait (s) |
|---|---|---|---|---|---|---|---|
| normal | fixed_start | 102.02 | 5187.0 | 54.3 | 0.00 | 0.00 | - |
| normal | fixed_tuned | 97.23 | 5177.0 | 274.5 | 0.00 | 0.00 | - |
| normal | max_pressure | 74.29 | 5179.5 | 0.7 | 0.00 | 0.00 | 146 |
| normal | no_guard | 74.29 | 5179.5 | 0.7 | 0.00 | 0.00 | 146 |
| rush | fixed_start | 210.97 | 5840.6 | 10080.6 | 0.00 | 0.00 | - |
| rush | fixed_tuned | 115.99 | 6194.1 | 3738.2 | 0.00 | 0.00 | - |
| rush | max_pressure | 110.25 | 6151.6 | 2476.2 | 0.00 | 0.00 | 150 |
| rush | no_guard | 110.07 | 6151.4 | 2457.6 | 0.00 | 0.00 | 150 |
| block | fixed_start | 105.61 | 5187.0 | 398.3 | 0.00 | 0.00 | - |
| block | fixed_tuned | 104.14 | 5177.0 | 1004.9 | 0.00 | 0.00 | - |
| block | max_pressure | 78.66 | 5179.9 | 186.3 | 0.00 | 0.00 | 146 |
| block | no_guard | 78.98 | 5179.3 | 176.6 | 0.00 | 0.00 | 151 |
| ambulance | fixed_start | 101.89 | 5198.0 | 55.9 | 0.00 | 21.35 | - |
| ambulance | fixed_tuned | 97.50 | 5187.4 | 297.8 | 0.00 | 68.04 | - |
| ambulance | max_pressure | 75.91 | 5190.8 | 3.6 | 0.00 | 4.67 | 163 |
| ambulance | no_guard | 75.91 | 5190.8 | 3.6 | 0.00 | 4.67 | 163 |

Delay difference, max_pressure minus fixed_tuned (95% CI)

- normal: -22.93 s +/- 0.55
- rush: -5.74 s +/- 0.97
- block: -25.48 s +/- 1.12
- ambulance: -21.59 s +/- 0.75

### Seeds 201-230

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) | Longest wait (s) |
|---|---|---|---|---|---|---|---|
| normal | fixed_start | 102.47 | 5206.2 | 80.3 | 0.00 | 0.00 | - |
| normal | fixed_tuned | 98.64 | 5196.3 | 479.0 | 0.00 | 0.00 | - |
| normal | max_pressure | 75.01 | 5203.7 | 5.2 | 0.00 | 0.00 | 146 |
| normal | no_guard | 75.01 | 5203.7 | 5.2 | 0.00 | 0.00 | 146 |
| rush | fixed_start | 213.07 | 5854.1 | 10076.1 | 0.00 | 0.00 | - |
| rush | fixed_tuned | 117.45 | 6209.7 | 3976.3 | 0.00 | 0.00 | - |
| rush | max_pressure | 112.91 | 6167.8 | 2732.6 | 0.00 | 0.00 | 151 |
| rush | no_guard | 112.58 | 6169.6 | 2746.2 | 0.00 | 0.00 | 152 |
| block | fixed_start | 106.12 | 5206.2 | 399.9 | 0.00 | 0.00 | - |
| block | fixed_tuned | 106.33 | 5195.9 | 1273.6 | 0.00 | 0.00 | - |
| block | max_pressure | 78.95 | 5202.4 | 187.8 | 0.00 | 0.00 | 148 |
| block | no_guard | 79.31 | 5202.9 | 187.7 | 0.00 | 0.00 | 152 |
| ambulance | fixed_start | 102.34 | 5217.1 | 81.6 | 0.00 | 19.85 | - |
| ambulance | fixed_tuned | 98.97 | 5206.8 | 499.7 | 0.00 | 66.71 | - |
| ambulance | max_pressure | 76.48 | 5211.3 | 2.7 | 0.00 | 5.03 | 166 |
| ambulance | no_guard | 76.48 | 5211.3 | 2.7 | 0.00 | 5.03 | 166 |

Delay difference, max_pressure minus fixed_tuned (95% CI)

- normal: -23.63 s +/- 0.83
- rush: -4.54 s +/- 1.70
- block: -27.39 s +/- 1.23
- ambulance: -22.50 s +/- 0.78

## Part D: Prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_2C.md. Implement Part B exactly, one step at a time.

- Copy the given code and diffs exactly. No own design, renaming, improvements or refactors.
- Touch only the files named in the current step. No new dependencies.
- Do not change any seed, tick count, setting or search range.
- Do not run tune_max_pressure; I run it myself. If another command times out, stop and tell me.
- On ANY issue or a number differing from the expected values, STOP, report the exact
  output, and ask before doing anything. No git commands that change the repository.

First reply with your plan only and wait for "Approved". At every stop, summarise:
files created, files modified, commands with real output, test results, results next
to the expected values, deviations, open questions.
```
