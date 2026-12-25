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
