import pytest

from app.core.config import Config
from app.simulation.engine import World
from app.simulation.live import LiveSimulation
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner


def test_adaptive_world_matches_the_console_runner():
    sim = LiveSimulation(Config(), 42)
    for _ in range(600):
        sim.step()
    assert sim.metrics()["adaptive"]["mean_delay_s"] == 56.47
    assert sim.metrics()["adaptive"]["generated"] == sim.metrics()["fixed"]["generated"] == 881


def test_same_seed_after_reset_gives_the_same_result():
    sim = LiveSimulation(Config(), 7)
    for _ in range(200):
        sim.step()
    first = sim.metrics()
    sim.reset(7)
    for _ in range(200):
        sim.step()
    assert sim.metrics() == first


def test_commands_apply_to_both_worlds():
    sim = LiveSimulation(Config(), 42)
    sim.block_junction("J5", "EB", 60)
    sim.ambulance("W2", "E2")
    for world in sim.worlds.values():
        assert world.blocks == [("J5", "W", 60)]
        assert [v.type for v in world.network.lanes["W2_J4_TL"].backlog] == ["ambulance"]
    assert [kind for _, kind, _ in sim.drain_events()] == ["BLOCK", "AMBULANCE"]


def test_rush_hour_switches_the_fixed_timer_plan_and_back():
    sim = LiveSimulation(Config(), 42)
    sim.rush_hour(30)
    sim.step()
    assert sim.plan == "rush"
    assert sim.worlds["fixed"].controller.cfg.fixed_greens == (50, 10, 35, 10)
    for _ in range(30):
        sim.step()
    assert sim.plan == "normal"


@pytest.mark.parametrize("entry, exit_, expected", [
    ("W2", "E2", ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")),
    ("N1", "S1", ("N1_J1_TL", "J1_J4_TL", "J4_J7_TL")),
    ("E3", "W3", ("E3_J9_TL", "J9_J8_TL", "J8_J7_TL")),
])
def test_straight_routes(entry, exit_, expected):
    assert LiveSimulation(Config(), 1).straight_route(entry, exit_) == expected


@pytest.mark.parametrize("entry, exit_", [("W2", "E1"), ("X1", "Y1"), ("J4", "E2")])
def test_bad_ambulance_routes_are_rejected(entry, exit_):
    with pytest.raises(ValueError):
        LiveSimulation(Config(), 1).ambulance(entry, exit_)


def test_snapshot_lists_every_vehicle_once():
    sim = LiveSimulation(Config(), 42)
    for _ in range(120):
        sim.step()
    snapshot = sim.snapshot("adaptive")
    ids = [v["id"] for v in snapshot["vehicles"]]
    lanes = sim.worlds["adaptive"].network.lanes.values()
    assert len(ids) == len(set(ids)) == sum(lane.occupancy_count for lane in lanes)
    assert len(snapshot["lanes"]) == 72 and len(snapshot["junctions"]) == 9
    assert all(0 <= v["pos_m"] <= 210 for v in snapshot["vehicles"])
