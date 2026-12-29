# Phase 6: deploy and release

One container serves both the page and the API, so the whole app has one link. Adds a free Render
deployment, the README and clearer wording in the decision panel. Signal behaviour does not change.

## Part A: your steps

1. Move `Current plan\PHASE_5.md` to `docs\`, save this file as `Current plan\PHASE_6.md`, replace
   `Current plan\PROJECT_PLAN.md` with the new copy, then:
```powershell
git add "Current plan" docs
git commit -m "docs: start phase 6"
git push
```
2. New opencode session in Plan mode with the prompt from Part C.

## Part B: implementation

### Step 1: one container

**`backend/app/core/settings.py`** (create or replace the whole file with this)

```python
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
```

**`backend/app/main.py`** (create or replace the whole file with this)

```python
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
```

**`backend/tests/test_static.py`** (create or replace the whole file with this)

```python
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
```

**`Dockerfile`** (create or replace the whole file with this)

```dockerfile
# Builds the frontend, then serves it and the API from one container.
FROM node:24-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 STATIC_DIR=/app/static

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=web /web/dist ./static

# One worker only: the simulation lives in this process. Hosts set PORT.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
```

**`.dockerignore`** (create or replace the whole file with this)

```text
# Only backend/ and frontend/ sources are needed to build the image.
.git
venv
.venv
**/node_modules
**/dist
**/__pycache__
**/.pytest_cache
.env
.env.*
Current plan
docs
backend/tests
```

**`docker-compose.yml`** (create or replace the whole file with this)

```yaml
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: traffic
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-traffic}
      POSTGRES_DB: traffic
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U traffic -d traffic"]
      interval: 5s
      timeout: 3s
      retries: 10

  api:
    build: .
    environment:
      DATABASE_URL: postgresql+asyncpg://traffic:${POSTGRES_PASSWORD:-traffic}@db:5432/traffic
      CORS_ORIGINS: ${CORS_ORIGINS:-http://localhost:5173}
      SIM_SPEED: ${SIM_SPEED:-1.0}
      SEED: ${SEED:-42}
    ports:
      - "127.0.0.1:8000:8000"
    depends_on:
      db:
        condition: service_healthy

volumes:
  pgdata:
```

**`render.yaml`** (create or replace the whole file with this)

```yaml
# Render Blueprint: one free web service, no external database.
services:
  - type: web
    runtime: docker
    name: adaptive-traffic-corridor
    plan: free
    region: singapore
    dockerfilePath: ./Dockerfile
    dockerContext: ./
    healthCheckPath: /health
    autoDeployTrigger: commit
    envVars:
      - key: DATABASE_URL
        value: sqlite+aiosqlite:////tmp/traffic.db
```

Run from `backend/`:

```powershell
..\venv\Scripts\python.exe -m pytest -q
```

Expected: `63 passed` (one Starlette warning is normal).

Commit, from the project root:
```powershell
git add backend/app backend/tests/test_static.py Dockerfile .dockerignore docker-compose.yml render.yaml
git commit -m "feat: serve the app from one container"
git push
```

### Step 2: frontend address, panel wording, README

**`frontend/src/api.ts`** (create or replace the whole file with this)

```ts
import type { Network, WorldName } from "./types/simulation";

// In development the API runs on port 8000. A production build is served by the API itself.
export const API_URL: string =
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? "http://localhost:8000" : window.location.origin);

export function socketUrl(world: WorldName): string {
  return `${API_URL.replace(/^http/, "ws")}/ws/simulation?world=${world}`;
}

export async function fetchNetwork(): Promise<Network> {
  const response = await fetch(`${API_URL}/api/network`);
  if (!response.ok) throw new Error(`network request failed: ${response.status}`);
  return response.json();
}

export async function command(path: string, body?: object): Promise<void> {
  const response = await fetch(`${API_URL}/api/${path}`, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${path} failed (${response.status})`);
}
```

**`frontend/src/components/hud/DecisionPanel.tsx`** (create or replace the whole file with this)

```tsx
import { useState } from "react";
import { useSignals } from "../../store/simStore";
import type { Phase } from "../../types/simulation";

const PHASES: Record<Phase, string> = {
  EW_TL: "East-West straight/left",
  EW_R: "East-West right turn",
  NS_TL: "North-South straight/left",
  NS_R: "North-South right turn",
};

/** Why the light that is showing was kept. */
const HOLDING: Record<string, string> = {
  MIN_GREEN: "Holding: every green lasts at least 10 s",
  MAX_PRESSURE: "Decided by pressure",
  MAX_GREEN: "The last green reached its 60 s limit",
  STARVATION: "A phase had waited more than 120 s",
  EMERGENCY: "Cleared for an ambulance",
  NO_DEMAND: "No vehicle is able to move",
  SCHEDULE: "Fixed timer: follows the clock, not the traffic",
};

/** Why the light changed, for one entry in the log. */
const BECAUSE: Record<string, string> = {
  MAX_PRESSURE: "highest pressure",
  MAX_GREEN: "60 s limit reached",
  STARVATION: "waited too long",
  EMERGENCY: "ambulance",
};

export default function DecisionPanel({ junction }: { junction: number }) {
  const [open, setOpen] = useState(true);
  const name = `J${junction + 1}`;
  const state = useSignals()?.find((j) => j.id === name);
  if (!state) return null;

  const most = Math.max(...state.phases.map((p) => p.queue), 1);
  const colour = state.signal === "GREEN" ? "green" : state.signal === "YELLOW" ? "yellow" : "red";

  return (
    <div className="decision">
      <button className="decision-title" onClick={() => setOpen(!open)} aria-expanded={open}>
        <b>{name}: why this light?</b>
        <span>{open ? "hide" : "show"}</span>
      </button>
      {open && (
        <>
          <p>
            <i className={`dot ${colour}`} />
            {PHASES[state.phase]} · {state.signal === "ALL_RED" ? "all red" : state.signal.toLowerCase()} {state.elapsed_s} s
          </p>
          <p className="muted">{HOLDING[state.reason] ?? state.reason}</p>

          <table>
            <thead>
              <tr>
                <th>Phase</th>
                <th>Waiting cars</th>
                <th>Pressure</th>
              </tr>
            </thead>
            <tbody>
              {state.phases.map((row) => (
                <tr key={row.phase} className={row.phase === state.phase ? "current" : ""}>
                  <td>{PHASES[row.phase]}</td>
                  <td>
                    <div className="queue">
                      <i style={{ width: `${(row.queue / most) * 100}%` }} />
                      <span>{row.queue}</span>
                    </div>
                  </td>
                  <td>{row.held ? "road ahead full" : (row.pressure ?? "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {state.log.length > 0 && (
            <>
              <p className="muted">
                Pressure = (cars waiting − cars expected ahead) ÷ 2. A green usually stays until its own queue clears or
                a time limit is reached. Pressure then picks who goes next. Log times are in seconds.
              </p>
              <ul>
                {state.log.map((entry) => (
                  <li key={entry.tick}>
                    <time>{entry.tick}</time>
                    {PHASES[entry.to_phase]}
                    <em>
                      {BECAUSE[entry.reason] ?? entry.reason} ·{" "}
                      {entry.phases.find((p) => p.phase === entry.to_phase)!.queue} waiting
                    </em>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
```

**`README.md`** (create or replace the whole file with this)

````markdown
# Adaptive Traffic Corridor

A 3x3 grid of signalised junctions in 3D, where a Max-Pressure controller picks each green from the
live queues. A tuned fixed timer runs beside it on the same traffic, so the two can be compared.

**Live demo:** DEMO_URL

The demo runs on a free server. The first visit can take about a minute while it wakes up. There is
one shared simulation, so other visitors see and can change what you do.

![The 3D view with the decision panel and delay chart](docs/screenshot.png)

## What you can do

- Watch any junction in 3D, from any of four directions
- Switch between Max-Pressure and the fixed timer
- Start a rush hour, block a junction or send an ambulance through
- See why each light changed: waiting cars, pressure and the last five switches

## Results

Mean delay per vehicle in seconds, over 30 simulation seeds that were not used for tuning
(300 s warm-up, 3600 s measured).

| Scenario | Fixed timer (tuned) | Max-Pressure | Change |
|---|---|---|---|
| Normal demand | 97.23 | 74.29 | 24% lower |
| Rush hour | 115.99 | 110.25 | 5% lower |
| Blocked junction | 104.14 | 78.66 | 24% lower |
| Ambulance, delay of the ambulance itself | 68.04 | 4.67 | 93% lower |

Full tables: [docs/benchmarks.md](docs/benchmarks.md) and
[a second set of 30 seeds](docs/benchmarks_seeds_201.md).

## Limits

- This is a simulation. None of these numbers come from a real road.
- At rush hour the gain over a well tuned timer is small.
- The longest wait is usually under 150 s but reached 166 s in ambulance runs.
- The controller reads exact queue lengths. A real junction would have to measure them.
- A green usually lasts until its queue clears, so a crowded road waits its turn.

## How it works

Every second the engine moves vehicles and runs the signal state machine (green, 3 s yellow,
2 s all red). While a light is green the controller applies these rules:

1. An ambulance gets its phase.
2. Every green lasts at least 10 s.
3. A phase that has waited 120 s goes next, and no green passes 60 s while others wait.
4. Otherwise it compares pressure: cars waiting minus cars already on the road ahead.

A lane that is nearly full is not fed more traffic.

## Run it

With Docker, from the project root:

```bash
docker compose up -d --build
```

Open http://localhost:8000.

For development, keep Docker running for the API and start the frontend with live reload
(Node 22.12+ or 24):

```bash
cd frontend
npm ci
npm run dev
```

Open http://localhost:5173.

## Tests

```bash
cd backend && python -m pytest -q
cd frontend && npm test
```

## Stack

Python 3.12, FastAPI, WebSockets, PostgreSQL (SQLite on the demo server), React, TypeScript,
Three.js through React Three Fiber, Docker.
````

Run from `frontend/`:

```powershell
npm test
npm run build
```

Expected: `Test Files  4 passed`, `Tests  13 passed`, and a successful build.

Commit, from the project root:
```powershell
git add frontend README.md
git commit -m "feat: same-origin frontend and README"
git push
```

## Part D: check, deploy, publish (you)

### 1. Check the container on your machine

Stop `npm run dev` if it is running. From the project root:

```powershell
docker compose up -d --build
```

Open http://localhost:8000 (not 5173) and press Start. You should see the full app.

If it works, remove the two files that are no longer used:

```powershell
git rm backend/Dockerfile backend/.dockerignore
git commit -m "chore: remove the old backend image files"
git push
```

### 2. Deploy on Render

1. Sign up at https://render.com with your GitHub account.
2. Choose **New**, then **Blueprint**, and connect `adaptive-traffic-corridor`.
3. Render reads `render.yaml`. Confirm the free plan and apply.
4. Wait for the build to finish, then open the service's `onrender.com` address.
5. Check `<your address>/health`: it should show `"status":"ok"`.

Good to know:

- A free service sleeps after 15 minutes without traffic and takes about a minute to wake.
- It gets 750 running hours a month.
- The database is a temporary file, so saved history is lost on restart. The app does not need it.
- All visitors share one simulation.
- Each push to GitHub redeploys.

### 3. Finish the README

1. In `README.md`, replace `DEMO_URL` with your address.
2. Take a screenshot of the running app and save it as `docs\screenshot.png`.
3. ```powershell
   git add README.md docs/screenshot.png
   git commit -m "docs: add live demo link and screenshot"
   git push
   ```

### 4. Record a demo video (about 60 seconds)

| Time | Do | Say |
|---|---|---|
| 0-10 s | Show the 3D view at 4x | "Nine junctions, each choosing its own green from live queues." |
| 10-25 s | Point at the decision panel | "This shows what the controller sees and why the light changed." |
| 25-35 s | Rush-hour button | "Rush hour: the gain over a tuned timer is smaller here, about 5%." |
| 35-45 s | Block J5 | "A blocked junction: it stops feeding the full road." |
| 45-55 s | Ambulance | "The ambulance gets green as it approaches." |
| 55-60 s | Show the results table | "About 24% less delay at normal demand, in simulation, over 30 seeds." |

## Part C: prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_6.md. Earlier phase files are finished; do not apply anything from
them. Implement Part B exactly, one step at a time. Part D is mine; do not do it.

- Copy the given code exactly. No own design, renaming, improvements or refactors.
- Create or replace only the files named in the current step. Do not delete files.
- Add no dependency. Do not alter existing tests or expected values.
- Do not start "npm run dev", uvicorn or Docker; I run those checks myself.
- On ANY issue (failed test, type error, unexpected output), STOP, report the exact output,
  give at most two options, and wait. No git commands that change the repository.

First reply with your plan only and wait for "Approved". Stop after each step so I can commit.
At every stop, summarise: files created, files modified, commands with real output, test
results, results next to the expected values, deviations, open questions.
```
