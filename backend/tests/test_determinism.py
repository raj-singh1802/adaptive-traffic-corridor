from app.core.config import Config
from app.simulation.engine import DualWorldRunner, World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.spawner import Spawner


def _run_fixed(seed, ticks):
    cfg = Config()
    world = World(cfg, FixedTimer(cfg))
    spawner = Spawner(cfg, seed)
    for t in range(ticks):
        world.step(t, spawner.step(t))
    return world.summary()


def test_same_seed_two_runs_give_identical_summary():
    assert _run_fixed(42, 600) == _run_fixed(42, 600)


def test_dual_world_runner_with_two_fixed_timers_gives_identical_summaries():
    cfg = Config()
    runner = DualWorldRunner(cfg, 42, FixedTimer(cfg), FixedTimer(cfg))
    for _ in range(600):
        runner.step()

    assert runner.world_a.summary() == runner.world_b.summary()
