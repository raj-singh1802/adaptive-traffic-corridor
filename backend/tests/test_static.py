from fastapi.testclient import TestClient

from app.core.settings import Settings
from app.main import create_app


def _client(tmp_path, static_dir):
    url = f"sqlite+aiosqlite:///{(tmp_path / 'test.db').as_posix()}"
    return TestClient(create_app(Settings(database_url=url, static_dir=static_dir)))


def test_built_frontend_is_served_next_to_the_api(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_text("<h1>corridor</h1>", encoding="utf-8")
    with _client(tmp_path, str(site)) as client:
        assert "corridor" in client.get("/").text
        assert client.get("/health").json()["status"] == "ok"
        assert len(client.get("/api/network").json()["junctions"]) == 9


def test_without_a_build_only_the_api_is_served(tmp_path):
    with _client(tmp_path, "") as client:
        assert client.get("/").status_code == 404
        assert client.get("/health").status_code == 200
