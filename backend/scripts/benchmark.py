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
