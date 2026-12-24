from app.core.config import Config
from app.simulation.engine import World


class _ConstantController:
    def __init__(self, phase):
        self.phase = phase

    def requested_phase(self, junction, signal, t):
        return self.phase


def test_metrics_summary_has_exact_keys_and_hand_built_values():
    world = World(Config(), _ConstantController("EW_TL"))
    arrivals = [(vehicle_id, ("W1_J1_TL",)) for vehicle_id in range(1, 22)]

    world.step(0, arrivals)
    assert world.summary() == {
        "generated": 21,
        "finished": 0,
        "in_network": 20,
        "backlog": 1,
        "mean_delay_s": 0.05,
        "max_queue": 0,
        "blocked_lane_seconds": 1,
        "gridlock_count": 0,
    }

    for t in range(1, 16):
        world.step(t, [])

    assert world.summary() == {
        "generated": 21,
        "finished": 1,
        "in_network": 20,
        "backlog": 0,
        "mean_delay_s": 3.48,
        "max_queue": 20,
        "blocked_lane_seconds": 16,
        "gridlock_count": 0,
    }
