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
