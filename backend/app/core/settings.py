import os
from dataclasses import dataclass, field


def _env(name, default):
    return field(default_factory=lambda: os.getenv(name, default))


@dataclass
class Settings:
    database_url: str = _env("DATABASE_URL", "postgresql+asyncpg://traffic:traffic@localhost:5432/traffic")
    cors_origins: str = _env("CORS_ORIGINS", "http://localhost:5173")
    sim_speed: float = field(default_factory=lambda: float(os.getenv("SIM_SPEED", "1.0")))
    seed: int = field(default_factory=lambda: int(os.getenv("SEED", "42")))
    static_dir: str = _env("STATIC_DIR", "")
    metrics_every_ticks: int = 5
    flush_every_s: float = 5.0
