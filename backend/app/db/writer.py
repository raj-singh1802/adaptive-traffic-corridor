import logging
from collections import deque

from app.db.models import Base

logger = logging.getLogger(__name__)
MAX_PENDING_ROWS = 5000


class MetricsWriter:
    """Buffers rows and writes them in batches. A database outage never stops the simulation."""

    def __init__(self, engine, sessions):
        self.engine = engine
        self.sessions = sessions
        self.runs = []
        self.rows = deque(maxlen=MAX_PENDING_ROWS)
        self.ready = False
        self.healthy = False

    def add_run(self, run):
        self.runs.append(run)

    def add(self, row):
        self.rows.append(row)

    async def flush(self):
        runs, rows = list(self.runs), list(self.rows)
        self.runs.clear()
        self.rows.clear()
        try:
            if not self.ready:
                async with self.engine.begin() as connection:
                    await connection.run_sync(Base.metadata.create_all)
                self.ready = True
            async with self.sessions() as session, session.begin():
                session.add_all(runs)
                await session.flush()
                session.add_all(rows)
            self.healthy = True
        except Exception as error:  # any database problem: keep the data and retry later
            if self.healthy or not self.ready:
                logger.warning("database unavailable: %s", error)
            self.healthy = False
            self.runs[:0] = runs
            newer = list(self.rows)
            self.rows.clear()
            self.rows.extend(rows + newer)
