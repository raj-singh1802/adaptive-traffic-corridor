from dataclasses import replace

from app.core.config import Config
from app.simulation.domain import Vehicle
from app.simulation.engine import World
from app.simulation.max_pressure import MaxPressure


def _setup(margin=0.0):
    cfg = replace(Config(), switch_margin=margin)
    controller = MaxPressure(cfg)
    world = World(cfg, controller)
    return world, controller, world.network.junctions["J1"], world.signals["J1"]


def _fill(world, lane_id, count, route=None):
    for index in range(count):
        world.network.lanes[lane_id].queue.append(
            Vehicle(id=1000 + index, route=route or (lane_id,), spawn_t=0))


def test_pressure_is_saturation_times_queue_minus_downstream():
    world, controller, junction, _ = _setup()
    _fill(world, "W1_J1_TL", 6)
    assert controller._pressure(junction, "EW_TL") == 3.0
    _fill(world, "J1_J2_TL", 10)
    expected = round(0.5 * (6 - (0.70 / 0.85) * 0.85 * 10), 6)
    assert controller._pressure(junction, "EW_TL") == expected


def test_highest_pressure_wins_on_a_decision_tick_after_min_green():
    world, controller, junction, signal = _setup()
    _fill(world, "N1_J1_TL", 8)
    _fill(world, "W1_J1_TL", 2)
    signal.elapsed = 9
    assert controller.requested_phase(junction, signal, 11) == "EW_TL"
    assert controller.requested_phase(junction, signal, 15) == "NS_TL"


def test_min_green_holds():
    world, controller, junction, signal = _setup()
    _fill(world, "N1_J1_TL", 8)
    signal.elapsed = 8
    assert controller.requested_phase(junction, signal, 15) == "EW_TL"


def test_max_green_forces_a_switch():
    world, controller, junction, signal = _setup()
    _fill(world, "W1_J1_TL", 15)
    _fill(world, "N1_J1_TL", 1)
    signal.elapsed = 59
    assert controller.requested_phase(junction, signal, 41) == "NS_TL"


def test_tie_keeps_current_phase():
    world, controller, junction, signal = _setup()
    _fill(world, "W1_J1_TL", 4)
    _fill(world, "N1_J1_TL", 4)
    signal.phase = "NS_TL"
    signal.elapsed = 9
    assert controller.requested_phase(junction, signal, 15) == "NS_TL"


def test_switch_margin_keeps_current_phase_unless_clearly_beaten():
    world, controller, junction, signal = _setup(margin=3.0)
    _fill(world, "W1_J1_TL", 2)
    _fill(world, "N1_J1_TL", 8)
    signal.elapsed = 9
    assert controller.requested_phase(junction, signal, 15) == "EW_TL"
    _fill(world, "N1_J1_TL", 2)
    assert controller.requested_phase(junction, signal, 20) == "NS_TL"
