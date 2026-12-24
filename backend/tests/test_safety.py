from app.core.config import Config
from app.simulation.engine import World
from app.simulation.fixed_timer import FixedTimer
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
