import uuid
from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Uuid, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class SimulationRun(Base):
    __tablename__ = "simulation_run"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    seed: Mapped[int]
    config: Mapped[dict] = mapped_column(JSON)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TickMetric(Base):
    __tablename__ = "tick_metric"
    __table_args__ = (Index("ix_tick_metric_run_mode_tick", "run_id", "mode", "tick"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_run.id"))
    tick: Mapped[int]
    mode: Mapped[str]
    total_queue: Mapped[int]
    finished: Mapped[int]
    mean_delay_s: Mapped[float]


class Event(Base):
    __tablename__ = "event"

    id: Mapped[int] = mapped_column(primary_key=True)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("simulation_run.id"), index=True)
    tick: Mapped[int]
    type: Mapped[str]
    payload: Mapped[dict] = mapped_column(JSON)
