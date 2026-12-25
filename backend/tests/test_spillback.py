from dataclasses import replace

from app.core.config import Config
from app.simulation.domain import Vehicle
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure


def _eligible(cfg):
    controller = MaxPressure(cfg)
    world = World(cfg, controller)
    lane = world.network.lanes["W1_J1_TL"]
    lane.queue.append(Vehicle(id=1, route=("W1_J1_TL", "J1_J2_TL"), spawn_t=0))
    world.network.lanes["J1_J2_TL"].blocked = True
    return controller._eligible(world.network.junctions["J1"], "EW_TL")


def test_lane_headed_into_a_blocked_lane_is_not_eligible():
    assert _eligible(Config()) == []


def test_guard_can_be_switched_off():
    assert _eligible(replace(Config(), spillback_guard=False)) == ["W1_J1_TL"]
