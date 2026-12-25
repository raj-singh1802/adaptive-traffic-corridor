import time

import pytest
from fastapi.testclient import TestClient

from app.core.settings import Settings
from app.main import create_app


def _settings(url):
    return Settings(database_url=url, sim_speed=200.0, flush_every_s=0.05)


def _wait(condition):
    for _ in range(200):
        if condition():
            return True
        time.sleep(0.02)
    return False


@pytest.fixture
def client(tmp_path):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    with TestClient(create_app(_settings(url))) as test_client:
        yield test_client


def test_start_streams_snapshots_and_saves_history(client):
    with client.websocket_connect("/ws/simulation?world=fixed") as socket:
        assert socket.receive_json()["tick"] == 0
        assert client.post("/api/sim/start").status_code == 202
        message = socket.receive_json()
        while message["tick"] < 10:
            message = socket.receive_json()
        assert message["world"] == "fixed"
        assert set(message["metrics"]) == {"adaptive", "fixed"}
    client.post("/api/sim/pause")
    assert _wait(lambda: client.get("/api/metrics/history").json().get("metrics"))
    assert client.get("/health").json() == {"status": "ok", "running": False, "database": True}


def test_commands_are_validated_and_logged(client):
    assert client.post("/api/chaos/rush-hour", json={}).status_code == 202
    assert client.post("/api/chaos/block-junction", json={"junction_id": "J99"}).status_code == 422
    assert client.post("/api/chaos/ambulance", json={"entry": "W2", "exit": "E1"}).status_code == 422
    assert client.post("/api/chaos/rush-hour", json={"duration_s": 1}).status_code == 422
    assert client.post("/api/chaos/ambulance", json={}).status_code == 202
    assert _wait(lambda: len(client.get("/api/metrics/history").json().get("events", [])) == 2)


def test_reset_starts_a_new_run(client):
    first = client.post("/api/sim/reset", json={"seed": 1}).json()
    second = client.post("/api/sim/reset", json={"seed": 2}).json()
    assert first["run_id"] != second["run_id"]
    assert second["tick"] == 0 and second["seed"] == 2


def test_network_geometry(client):
    body = client.get("/api/network").json()
    assert len(body["junctions"]) == 9 and len(body["lanes"]) == 72


def test_simulation_keeps_running_without_a_database():
    url = "postgresql+asyncpg://nobody:nothing@127.0.0.1:1/none"
    with TestClient(create_app(_settings(url))) as client:
        assert _wait(lambda: client.post("/api/sim/start").json()["tick"] > 10)
        assert client.get("/health").json()["database"] is False
        assert client.get("/api/metrics/history").status_code == 503
