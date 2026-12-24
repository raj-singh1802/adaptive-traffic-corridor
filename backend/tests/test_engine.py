from app.core.config import Config
from app.simulation.domain import Vehicle
from app.simulation.engine import World


class _ConstantController:
    def __init__(self, phase):
        self.phase = phase

    def requested_phase(self, junction, signal, t):
        return self.phase


def test_vehicle_queues_after_ceil_length_over_speed_ticks():
    world = World(Config(), _ConstantController("EW_TL"))
    lane = world.network.lanes["W1_J1_R"]

    world.step(0, [(1, ("W1_J1_R",))])
    assert len(lane.moving) == 1
    assert len(lane.queue) == 0
    assert lane.moving[0].ticks_on_lane == 1

    for t in range(1, 13):
        world.step(t, [])
        assert len(lane.moving) == 1
        assert len(lane.queue) == 0
    assert lane.moving[0].ticks_on_lane == 13

    world.step(13, [])
    assert len(lane.moving) == 0
    assert len(lane.queue) == 1
    assert lane.queue[0].id == 1


def test_vehicle_does_not_leave_on_red():
    world = World(Config(), _ConstantController("EW_TL"))
    lane = world.network.lanes["W1_J1_R"]

    for t in range(14):
        world.step(t, [(1, ("W1_J1_R",))] if t == 0 else [])
    assert len(lane.queue) == 1

    for t in range(14, 44):
        world.step(t, [])
        assert len(lane.queue) == 1
        assert len(lane.moving) == 0

    assert world.finished == 0
    assert lane.credit == 0.0


def test_full_next_lane_holds_vehicle():
    world = World(Config(), _ConstantController("EW_TL"))
    lane = world.network.lanes["W1_J1_TL"]
    next_lane = world.network.lanes["J1_J2_R"]

    for index in range(next_lane.capacity):
        next_lane.queue.append(Vehicle(id=100 + index, route=("J1_J2_R",), spawn_t=0))
    vehicle = Vehicle(id=1, route=("W1_J1_TL", "J1_J2_R"), spawn_t=0)
    lane.queue.append(vehicle)

    assert next_lane.occupancy_count == next_lane.capacity == 30

    for t in range(10):
        world.step(t, [])
        assert lane.queue[0] is vehicle
        assert vehicle.route_index == 0
        assert len(lane.moving) == 0
        assert next_lane.occupancy_count == next_lane.capacity
        assert world.finished == 0

    assert lane.credit == 1.0


def test_blocked_flag_sets_at_85_percent_and_clears_below_70_percent():
    world = World(Config(), _ConstantController("EW_TL"))
    lane = world.network.lanes["W1_J1_R"]
    assert lane.capacity == 20

    def set_queued(count):
        while len(lane.queue) > count:
            lane.queue.pop()
        while len(lane.queue) < count:
            lane.queue.append(Vehicle(id=len(lane.queue) + 1, route=("W1_J1_R",), spawn_t=0))

    set_queued(16)
    world.step(0, [])
    assert lane.blocked is False

    set_queued(17)
    world.step(1, [])
    assert lane.blocked is True

    set_queued(14)
    world.step(2, [])
    assert lane.blocked is True

    set_queued(13)
    world.step(3, [])
    assert lane.blocked is False
