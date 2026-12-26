from app.core.config import Config
from app.simulation.live import LiveSimulation

PHASES = {"EW_TL", "EW_R", "NS_TL", "NS_R"}


def run(ticks):
    sim = LiveSimulation(Config(), 42)
    for _ in range(ticks):
        sim.step()
    return sim


def test_snapshot_shows_every_phase_and_its_queue():
    sim = run(300)
    for name in ("adaptive", "fixed"):
        snapshot = sim.snapshot(name)
        total = sum(row["queue"] for j in snapshot["junctions"] for row in j["phases"])
        assert total == sim.queue_totals(name)
        assert all({row["phase"] for row in j["phases"]} == PHASES for j in snapshot["junctions"])


def test_only_the_adaptive_controller_has_scores_and_a_log():
    sim = run(300)
    adaptive = sim.snapshot("adaptive")["junctions"]
    fixed = sim.snapshot("fixed")["junctions"]
    assert all(row["pressure"] is not None for j in adaptive for row in j["phases"])
    assert all(row["pressure"] is None for j in fixed for row in j["phases"])
    assert all(j["log"] == [] for j in fixed)


def test_log_keeps_the_latest_switches_newest_first():
    sim = run(600)
    for junction in sim.snapshot("adaptive")["junctions"]:
        log = junction["log"]
        assert 0 < len(log) <= 5
        assert [e["tick"] for e in log] == sorted((e["tick"] for e in log), reverse=True)
        for entry in log:
            assert entry["from_phase"] != entry["to_phase"]
            assert entry["reason"] in {"MAX_PRESSURE", "MAX_GREEN", "STARVATION", "EMERGENCY"}


def test_reading_the_explanation_does_not_change_the_run():
    watched, unwatched = LiveSimulation(Config(), 42), run(600)
    for _ in range(600):
        watched.step()
        watched.snapshot("adaptive")
    assert watched.metrics() == unwatched.metrics()
