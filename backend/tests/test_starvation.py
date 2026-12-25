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
