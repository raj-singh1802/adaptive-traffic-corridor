from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import routes, websocket
from app.api.service import SimulationService
from app.core.settings import Settings
from app.db.session import make_engine
from app.db.writer import MetricsWriter


def create_app(settings=None):
    settings = settings or Settings()

    @asynccontextmanager
    async def lifespan(app):
        engine, sessions = make_engine(settings.database_url)
        app.state.service = SimulationService(settings, MetricsWriter(engine, sessions))
        app.state.service.start_background()
        yield
        await app.state.service.stop_background()
        await engine.dispose()

    app = FastAPI(title="Adaptive Traffic Corridor", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins.split(","),
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.include_router(routes.router)
    app.include_router(websocket.router)
    # Mounted last, so the API routes above always win.
    if settings.static_dir and Path(settings.static_dir).is_dir():
        app.mount("/", StaticFiles(directory=settings.static_dir, html=True), name="frontend")
    return app


app = create_app()
