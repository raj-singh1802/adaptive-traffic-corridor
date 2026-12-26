import asyncio
import contextlib
import dataclasses
import logging
import uuid

from app.core.config import Config
from app.db.models import Event, SimulationRun, TickMetric
from app.simulation.live import WORLDS, LiveSimulation

logger = logging.getLogger(__name__)


class SimulationService:
    """Owns the simulation. Everything runs on one event loop, so no locks are needed."""

    def __init__(self, settings, writer):
        self.settings = settings
        self.writer = writer
        self.cfg = Config()
        self.sim = LiveSimulation(self.cfg, settings.seed)
        self.running = False
        self.speed = settings.sim_speed
        self.clients = {name: set() for name in WORLDS}
        self.tasks = []
        self._new_run()

    def _new_run(self):
        self.run_id = uuid.uuid4()
        self.writer.add_run(SimulationRun(id=self.run_id, seed=self.sim.seed, config=dataclasses.asdict(self.cfg)))

    def start_background(self):
        self.tasks = [asyncio.create_task(self._tick_loop()), asyncio.create_task(self._flush_loop())]

    async def stop_background(self):
        for task in self.tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await self.writer.flush()

    async def _tick_loop(self):
        while True:
            await asyncio.sleep(1.0 / self.speed)
            if self.running:
                try:
                    self.tick()
                except Exception:
                    logger.exception("simulation tick failed; pausing")
                    self.running = False

    async def _flush_loop(self):
        while True:
            await self.writer.flush()
            await asyncio.sleep(self.settings.flush_every_s)

    def tick(self):
        self.sim.step()
        self._collect_events()
        if self.sim.tick % self.settings.metrics_every_ticks == 0:
            metrics = self.sim.metrics()
            for mode in WORLDS:
                self.writer.add(TickMetric(
                    run_id=self.run_id, tick=self.sim.tick, mode=mode,
                    total_queue=self.sim.queue_totals(mode),
                    finished=metrics[mode]["throughput"],
                    mean_delay_s=metrics[mode]["mean_delay_s"],
                ))
        self.publish()

    def _collect_events(self):
        for tick, kind, payload in self.sim.drain_events():
            self.writer.add(Event(run_id=self.run_id, tick=tick, type=kind, payload=payload))

    def command(self, name, *args):
        getattr(self.sim, name)(*args)
        self._collect_events()

    def reset(self, seed):
        self.sim.reset(seed)
        self._new_run()
        self.publish()

    def status(self):
        return {"run_id": str(self.run_id), "tick": self.sim.tick, "seed": self.sim.seed, "running": self.running}

    def message(self, world):
        return {**self.sim.snapshot(world), "run_id": str(self.run_id),
                "running": self.running, "speed": self.speed}

    def publish(self):
        for world, queues in self.clients.items():
            if not queues:
                continue
            message = self.message(world)
            for queue in queues:
                if queue.full():  # slow client: drop the old snapshot
                    queue.get_nowait()
                queue.put_nowait(message)
