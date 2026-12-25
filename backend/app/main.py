from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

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
    app.include_router(routes.router)
    app.include_router(websocket.router)
    return app


app = create_app()
