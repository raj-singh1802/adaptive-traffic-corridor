from app.simulation.signal_fsm import Signal


def test_signal_has_exactly_three_yellow_ticks_then_two_all_red_ticks():
    signal = Signal()

    assert signal.state == "GREEN"
    assert signal.phase == "EW_TL"
    assert signal.pending is None
    assert signal.elapsed == -1

    states = []
    for _ in range(3):
        signal.step("EW_R")
        states.append(signal.state)
    assert states == ["YELLOW", "YELLOW", "YELLOW"]

    states = []
    for _ in range(2):
        signal.step("EW_R")
        states.append(signal.state)
    assert states == ["ALL_RED", "ALL_RED"]

    signal.step("EW_R")
    assert signal.state == "GREEN"
    assert signal.phase == "EW_R"
    assert signal.pending is None


def test_requests_during_clearance_are_ignored():
    signal = Signal()
    signal.step("EW_R")
    assert signal.state == "YELLOW"
    assert signal.pending == "EW_R"

    signal.step("NS_TL")
    assert signal.state == "YELLOW"
    assert signal.pending == "EW_R"

    signal.step("NS_R")
    assert signal.state == "YELLOW"
    assert signal.pending == "EW_R"

    signal.step("EW_TL")
    assert signal.state == "ALL_RED"
    assert signal.pending == "EW_R"

    signal.step("NS_TL")
    assert signal.state == "ALL_RED"
    assert signal.pending == "EW_R"

    signal.step("NS_R")
    assert signal.state == "GREEN"
    assert signal.phase == "EW_R"
    assert signal.pending is None


def test_override_replaces_the_pending_phase_during_clearance():
    signal = Signal()
    signal.step("EW_R")
    signal.step("NS_TL", override=True)
    for _ in range(4):
        signal.step("NS_TL")
    assert signal.state == "GREEN"
    assert signal.phase == "NS_TL"
