from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
from app.simulation.max_pressure import MaxPressure
from app.simulation.spawner import Spawner


def test_green_lanes_belong_to_one_phase_and_no_lane_exceeds_capacity():
    cfg = Config()
    spawner = Spawner(cfg, seed=42)
    world = World(cfg, FixedTimer(cfg))

    for t in range(2000):
        arrivals = spawner.step(t)
        world.step(t, arrivals)

        for junction_id, junction in world.network.junctions.items():
            signal = world.signals[junction_id]
            assert signal.state in ("GREEN", "YELLOW", "ALL_RED")

            if signal.state == "GREEN":
                green_lanes = set(junction.phases[signal.phase])
                phases_covering_green = [
                    phase
                    for phase, lane_ids in junction.phases.items()
                    if green_lanes.issubset(lane_ids)
                ]
                assert phases_covering_green == [signal.phase]

        for lane in world.network.lanes.values():
            assert lane.occupancy_count <= lane.capacity


def test_any_lane_that_loses_a_vehicle_is_green_and_in_its_current_phase():
    cfg = Config()
    spawner = Spawner(cfg, seed=42)
    world = World(cfg, FixedTimer(cfg))

    for t in range(2000):
        before = {}
        for lane_id, lane in world.network.lanes.items():
            before[lane_id] = {vehicle.id for vehicle in lane.moving} | {
                vehicle.id for vehicle in lane.queue
            }

        arrivals = spawner.step(t)
        world.step(t, arrivals)

        for lane_id, lane in world.network.lanes.items():
            after = {vehicle.id for vehicle in lane.moving} | {
                vehicle.id for vehicle in lane.queue
            }
            if before[lane_id] - after:
                signal = world.signals[lane.junction_id]
                junction = world.network.junctions[lane.junction_id]
                assert signal.state == "GREEN"
                assert lane_id in junction.phases[signal.phase]


def test_max_pressure_with_ambulances_only_discharges_on_green():
    cfg = Config()
    world = World(cfg, MaxPressure(cfg))
    spawner = Spawner(cfg, seed=42)
    route = ("W2_J4_TL", "J4_J5_TL", "J5_J6_TL")
    for t in range(2000):
        if t % 100 == 50:
            world.add_ambulance(t, route)
        before = {i: {v.id for v in lane.queue} | {v.id for v in lane.moving}
                  for i, lane in world.network.lanes.items()}
        world.step(t, spawner.step(t))
        for lane_id, lane in world.network.lanes.items():
            now = {v.id for v in lane.queue} | {v.id for v in lane.moving}
            assert lane.occupancy_count <= lane.capacity
            if before[lane_id] - now:
                signal = world.signals[lane.junction_id]
                assert signal.state == "GREEN"
                assert lane_id in world.network.junctions[lane.junction_id].phases[signal.phase]
