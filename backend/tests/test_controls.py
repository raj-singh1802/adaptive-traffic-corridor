import pytest
from fastapi.testclient import TestClient

from app.core.config import Config
from app.core.settings import Settings
from app.main import create_app
from app.simulation.live import LiveSimulation


@pytest.mark.parametrize("direction, side", [("EB", "W"), ("WB", "E"), ("NB", "S"), ("SB", "N")])
def test_rush_hour_loads_the_chosen_side(direction, side):
    sim = LiveSimulation(Config(), 42)
    sim.rush_hour(600, direction)
    counts = {s: 0 for s in "NESW"}
    for tick in range(600):
        for _, route in sim.spawner.step(tick):
            counts[route[0][0]] += 1
    assert max(counts, key=counts.get) == side


@pytest.mark.parametrize("direction, plan", [("EB", "rush"), ("WB", "normal"), ("NB", "normal")])
def test_fixed_timer_uses_its_rush_plan_only_eastbound(direction, plan):
    sim = LiveSimulation(Config(), 42)
    sim.rush_hour(30, direction)
    sim.step()
    assert sim.plan == plan


def test_speed_can_be_changed_and_is_validated(tmp_path):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    with TestClient(create_app(Settings(database_url=url, sim_speed=1.0))) as client:
        with client.websocket_connect("/ws/simulation") as socket:
            assert socket.receive_json()["speed"] == 1.0
            assert client.post("/api/sim/speed", json={"speed": 4}).status_code == 202
            assert socket.receive_json()["speed"] == 4
        assert client.post("/api/sim/speed", json={"speed": 100}).status_code == 422
