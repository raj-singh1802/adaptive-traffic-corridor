from app.core.config import Config
from app.simulation.network import build_network
from app.simulation.spawner import Spawner


def test_network_has_nine_junctions():
    network = build_network(Config())

    assert len(network.junctions) == 9


def test_network_has_expected_lanes():
    network = build_network(Config())

    assert len(network.lanes) == 72

    internal = [lane for lane in network.lanes.values() if lane.id.split("_")[0].startswith("J")]
    entry = [lane for lane in network.lanes.values() if not lane.id.split("_")[0].startswith("J")]

    assert len(internal) == 48
    assert all(lane.capacity == 30 for lane in internal)
    assert all(lane.length_m == 210 for lane in internal)

    assert len(entry) == 24
    assert all(lane.capacity == 20 for lane in entry)
    assert all(lane.length_m == 140 for lane in entry)


def test_each_junction_has_four_phases_covering_all_eight_lanes_once():
    network = build_network(Config())

    for junction in network.junctions.values():
        assert len(junction.phases) == 4

        phase_lanes = [lane_id for lane_ids in junction.phases.values() for lane_id in lane_ids]
        junction_lanes = {lane.id for lane in network.lanes.values() if lane.junction_id == junction.id}

        assert len(phase_lanes) == 8
        assert len(set(phase_lanes)) == 8
        assert set(phase_lanes) == junction_lanes


def test_spawner_generates_500_routes_without_repeating_a_junction_and_chains_lanes():
    cfg = Config()
    network = build_network(cfg)
    spawner = Spawner(cfg, 42)

    routes = []
    t = 0
    while len(routes) < 500:
        routes.extend(route for _, route in spawner.step(t))
        t += 1
    routes = routes[:500]

    assert len(routes) == 500

    for route in routes:
        assert route

        for lane_id in route:
            assert lane_id in network.lanes

        junctions = [network.lanes[lane_id].junction_id for lane_id in route]
        assert len(set(junctions)) == len(junctions)

        for index in range(len(route) - 1):
            current_lane = network.lanes[route[index]]
            next_lane_id = route[index + 1]
            assert next_lane_id.startswith(current_lane.junction_id + "_")
