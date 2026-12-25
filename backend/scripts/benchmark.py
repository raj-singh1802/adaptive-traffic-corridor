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
