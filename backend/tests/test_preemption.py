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
