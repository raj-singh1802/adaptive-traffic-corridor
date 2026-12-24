from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.spawner import Spawner


def test_generated_equals_finished_plus_in_network_plus_backlog_every_100_ticks():
    cfg = Config()
    world = World(cfg, FixedTimer(cfg))
    spawner = Spawner(cfg, seed=42)

    for t in range(2000):
        world.step(t, spawner.step(t))

        if (t + 1) % 100 == 0:
            summary = world.summary()
            assert summary["generated"] == (
                summary["finished"] + summary["in_network"] + summary["backlog"]
            )
