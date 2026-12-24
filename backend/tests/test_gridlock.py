from app.core.config import Config
from app.simulation.domain import Vehicle
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer


def test_gridlock_is_counted_once_after_gridlock_after_s_ticks():
    cfg = Config()
    world = World(cfg, FixedTimer(cfg))

    loop = ("J1_J2_R", "J2_J5_R", "J5_J4_R", "J4_J1_R")
    for index, lane_id in enumerate(loop):
        next_lane_id = loop[(index + 1) % len(loop)]
        lane = world.network.lanes[lane_id]
        assert lane.capacity == 30
        for vehicle_id in range(1, 31):
            lane.queue.append(
                Vehicle(
                    id=vehicle_id,
                    route=(lane_id, next_lane_id),
                    spawn_t=0,
                )
            )

    for t in range(59):
        world.step(t, [])
    assert world.summary()["gridlock_count"] == 0
    assert world.events == []

    world.step(59, [])
    assert world.summary()["gridlock_count"] == 1
    assert world.events == [
        {
            "type": "GRIDLOCK",
            "tick": 59,
            "lanes": ["J4_J1_R", "J1_J2_R", "J2_J5_R", "J5_J4_R"],
        }
    ]

    for t in range(60, 200):
        world.step(t, [])
    assert world.summary()["gridlock_count"] == 1
    assert len(world.events) == 1
