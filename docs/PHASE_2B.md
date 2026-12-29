# Phase 2B: Tune the fixed timer and rerun the benchmark

Copy the code exactly. Max-Pressure is not changed in this phase. Config defaults stay the same, so every Phase 1 and Phase 2 reference number must still hold.

## Part A: Steps for you

1. Keep one phase file in `Current plan/`: move `PHASE_2.md` to `docs/`, and save this file as `Current plan/PHASE_2B.md`.
2. Commit, then start a new opencode session in Plan mode with the prompt in Part D.

```powershell
Move-Item "Current plan\PHASE_2.md" docs\PHASE_2.md
git add -A "Current plan" docs/PHASE_2.md
git commit -m "docs: add phase 2b spec"
git push
```

## Part B: Implementation steps

### Step 1: Configurable fixed timer

**`backend/app/core/config.py`** (apply exactly this change)

```diff
--- a/backend/app/core/config.py
+++ b/backend/app/core/config.py
@@ -21,6 +21,7 @@
     gridlock_after_s: int = 60
     fixed_greens: tuple[int, ...] = (30, 10, 30, 10)
     fixed_offsets: tuple[int, ...] = (0, 21, 42)
+    fixed_row_offsets: tuple[int, ...] = (0, 0, 0)
     decision_interval_s: int = 5
     min_green_s: int = 10
     max_green_s: int = 40
```

**`backend/app/simulation/fixed_timer.py`** (replace the whole file with this)

```python
class FixedTimer:
    def __init__(self, cfg):
        self.cfg = cfg
        clearance = cfg.yellow_s + cfg.all_red_s
        ew_tl, ew_r, ns_tl, ns_r = cfg.fixed_greens
        self.ew_r_from = ew_tl
        self.ns_tl_from = self.ew_r_from + clearance + ew_r
        self.ns_r_from = self.ns_tl_from + clearance + ns_tl
        self.ew_tl_from = self.ns_r_from + clearance + ns_r
        self.cycle = self.ew_tl_from + clearance

    def requested_phase(self, junction, signal, t) -> str:
        offset = self.cfg.fixed_offsets[junction.col] + self.cfg.fixed_row_offsets[junction.row]
        p = (t - offset) % self.cycle
        if self.ew_r_from <= p < self.ns_tl_from:
            return "EW_R"
        if self.ns_tl_from <= p < self.ns_r_from:
            return "NS_TL"
        if self.ns_r_from <= p < self.ew_tl_from:
            return "NS_R"
        return "EW_TL"
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m pytest -v
..\venv\Scripts\python.exe -m scripts.run_console --seed 42
```

Expected: 32 passed, and `mean_delay_s` still 97.16.

```powershell
git add backend/app/core/config.py backend/app/simulation/fixed_timer.py
git commit -m "feat: make fixed timer greens and offsets configurable"
git push
```

### Step 2: Tuning script

**`backend/scripts/tune_fixed.py`** (replace the whole file with this)

```python
import itertools
import statistics
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.spawner import Spawner

WARMUP, TOTAL = 300, 2100
SCREEN_SEEDS = range(101, 104)
FINAL_SEEDS = range(101, 111)
THROUGH_GREENS = (15, 20, 25, 30, 35, 40, 45)
RIGHT_GREENS = (10, 15)
START = ((30, 10, 30, 10), 21, 0)


def config_for(plan):
    greens, dx, dy = plan
    return replace(Config(), fixed_greens=greens,
                   fixed_offsets=(0, dx, 2 * dx), fixed_row_offsets=(0, dy, 2 * dy))


def run(job):
    scenario, plan, seed = job
    cfg = config_for(plan)
    world = World(cfg, FixedTimer(cfg))
    spawner = Spawner(cfg, seed, rush=(WARMUP, TOTAL) if scenario == "rush" else None)
    for t in range(TOTAL):
        if t == WARMUP:
            stopped, generated = world.metrics.total_stopped_s, world.metrics.generated
        world.step(t, spawner.step(t))
    return (world.metrics.total_stopped_s - stopped) / (world.metrics.generated - generated)


def rank(pool, scenario, plans, seeds):
    plans = list(dict.fromkeys(plans))
    jobs = [(scenario, plan, seed) for plan in plans for seed in seeds]
    delays = list(pool.map(run, jobs, chunksize=4))
    n = len(seeds)
    scored = [(statistics.mean(delays[i * n:(i + 1) * n]), plan) for i, plan in enumerate(plans)]
    return sorted(scored)


def offset_values(greens):
    cycle = sum(greens) + 20
    return sorted({round(cycle * k / 6) for k in range(6)} | {21 % cycle})


def neighbours(plan):
    greens, dx, dy = plan
    cycle = sum(greens) + 20
    out = [plan]
    for i in range(4):
        for step in (-5, 5):
            changed = list(greens)
            changed[i] += step
            if changed[i] >= 10:
                out.append((tuple(changed), dx, dy))
    for step in (-5, 5):
        out.append((greens, (dx + step) % cycle, dy))
        out.append((greens, dx, (dy + step) % cycle))
    return out


def tune(pool, scenario):
    splits = [(a, b, c, d) for a, b, c, d in itertools.product(
        THROUGH_GREENS, RIGHT_GREENS, THROUGH_GREENS, RIGHT_GREENS)]
    first = rank(pool, scenario, [(g, o, o) for g in splits for o in (0, 21)], SCREEN_SEEDS)
    best_splits = list(dict.fromkeys(plan[0] for _, plan in first))[:8]
    second = rank(pool, scenario, [
        (g, dx, dy) for g in best_splits for dx in offset_values(g) for dy in offset_values(g)
    ], SCREEN_SEEDS)
    best = second[0]
    for _ in range(8):
        step = rank(pool, scenario, neighbours(best[1]), SCREEN_SEEDS)[0]
        if step[0] >= best[0]:
            break
        best = step
    finalists = [plan for _, plan in second[:9]] + [best[1], START]
    final = rank(pool, scenario, finalists, FINAL_SEEDS)
    start_delay = next(d for d, plan in final if plan == START)
    delay, plan = final[0]
    print(f"{scenario}: greens={plan[0]} column_offset={plan[1]} row_offset={plan[2]} "
          f"delay={delay:.2f} starting_plan_delay={start_delay:.2f}")
    for d, p in final[1:4]:
        print(f"  next: {p} {d:.2f}")


def main():
    with ProcessPoolExecutor() as pool:
        for scenario in ("normal", "rush"):
            tune(pool, scenario)


if __name__ == "__main__":
    main()
```

Run from `backend/`. It took about 10 minutes on a 2-core machine:

```powershell
..\venv\Scripts\python.exe -m scripts.tune_fixed
```

Expected output:

```text
normal: greens=(20, 10, 20, 10) column_offset=21 row_offset=21 delay=95.76 starting_plan_delay=101.93
  next: ((40, 10, 40, 10), 0, 0) 95.92
  next: ((20, 10, 20, 10), 21, 53) 96.25
  next: ((20, 10, 20, 10), 21, 27) 96.62
rush: greens=(50, 10, 35, 10) column_offset=14 row_offset=19 delay=111.27 starting_plan_delay=152.96
  next: ((45, 10, 30, 10), 19, 19) 114.50
  next: ((45, 10, 30, 10), 21, 19) 115.65
  next: ((45, 10, 30, 10), 19, 21) 115.85
```

```powershell
git add backend/scripts/tune_fixed.py
git commit -m "feat: add fixed timer tuning search"
git push
```

### Step 3: Benchmark against the tuned timer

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
        "- fixed_start: the untuned starting plan.",
        "- fixed_tuned: plan from scripts/tune_fixed.py (one for rush hour, one for all other scenarios).",
        "- max_pressure and no_guard: not tuned.",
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
            d = [a["delay"] - b["delay"] for a, b in zip(results["max_pressure"], results["fixed_tuned"])]
            half = 2.045 * statistics.stdev(d) / len(d) ** 0.5
            diffs.append(f"- {scenario}: {statistics.mean(d):+.2f} s +/- {half:.2f}")
    lines += ["", "## Delay difference, max_pressure minus fixed_tuned (95% CI)", ""] + diffs
    text = "\n".join(lines) + "\n"
    out = Path(__file__).resolve().parents[2] / "docs" / "benchmarks.md"
    out.parent.mkdir(exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(text)


if __name__ == "__main__":
    main()
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m scripts.benchmark
```

```powershell
git add backend/scripts/benchmark.py docs/benchmarks.md
git commit -m "feat: benchmark against tuned fixed timer"
git push
```

## Part C: Expected benchmark

| Scenario | Controller | Mean delay (s) | Finished | Blocked lane-s | Gridlocks | Ambulance delay (s) |
|---|---|---|---|---|---|---|
| normal | fixed_start | 102.02 | 5187.0 | 54.3 | 0.00 | 0.00 |
| normal | fixed_tuned | 97.23 | 5177.0 | 274.5 | 0.00 | 0.00 |
| normal | max_pressure | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| normal | no_guard | 82.71 | 5175.9 | 6.0 | 0.00 | 0.00 |
| rush | fixed_start | 210.97 | 5840.6 | 10080.6 | 0.00 | 0.00 |
| rush | fixed_tuned | 115.99 | 6194.1 | 3738.2 | 0.00 | 0.00 |
| rush | max_pressure | 212.34 | 5796.1 | 11933.9 | 0.00 | 0.00 |
| rush | no_guard | 216.64 | 5773.1 | 13023.0 | 0.00 | 0.00 |
| block | fixed_start | 105.61 | 5187.0 | 398.3 | 0.00 | 0.00 |
| block | fixed_tuned | 104.14 | 5177.0 | 1004.9 | 0.00 | 0.00 |
| block | max_pressure | 88.96 | 5174.8 | 269.7 | 0.00 | 0.00 |
| block | no_guard | 88.73 | 5175.1 | 287.1 | 0.00 | 0.00 |
| ambulance | fixed_start | 101.89 | 5198.0 | 55.9 | 0.00 | 21.35 |
| ambulance | fixed_tuned | 97.50 | 5187.4 | 297.8 | 0.00 | 68.04 |
| ambulance | max_pressure | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |
| ambulance | no_guard | 84.21 | 5186.8 | 1.9 | 0.00 | 5.13 |

Delay difference, max_pressure minus fixed_tuned (95% CI)

- normal: -14.52 s +/- 0.46
- rush: +96.35 s +/- 4.67
- block: -15.18 s +/- 0.94
- ambulance: -13.29 s +/- 0.51

## Part D: Prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_2B.md. Implement Part B exactly, one step at a time.

- Copy the given code and diffs exactly. No own design, renaming, improvements or refactors.
- Touch only the files named in the current step. No new dependencies.
- Do not change Max-Pressure or any seed, tick count or search range.
- Long commands: if one times out, stop and tell me.
- On ANY issue or a number differing from the expected values, STOP, report the exact
  output, and ask before doing anything. No git commands that change the repository.

First reply with your plan only and wait for "Approved". At every stop, summarise:
files created, files modified, commands with real output, test results, results next
to the expected values, deviations, open questions.
```
