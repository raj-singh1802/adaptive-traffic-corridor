from app.core.config import Config
from app.simulation.network import build_network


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
