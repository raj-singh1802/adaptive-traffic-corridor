from app.core.config import Config
from app.simulation.fixed_timer import FixedTimer
from app.simulation.network import build_network
from app.simulation.signal_fsm import Signal


def test_fixed_timer_column_zero_green_counts():
    cfg = Config()
    network = build_network(cfg)
    junction = network.junctions["J1"]
    assert junction.col == 0

    timer = FixedTimer(cfg)
    signal = Signal()
    phase_order = ["EW_TL", "EW_R", "NS_TL", "NS_R"]
    counts = {phase: 0 for phase in phase_order}

    for t in range(100):
        signal.step(timer.requested_phase(junction, signal, t))
        if signal.state == "GREEN":
            counts[signal.phase] += 1

    assert list(counts.keys()) == phase_order
    assert [counts[phase] for phase in phase_order] == [30, 10, 30, 10]
