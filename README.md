# Adaptive Traffic Corridor

A 3x3 grid of signalised junctions in 3D, where a Max-Pressure controller picks each green from the
live queues. A tuned fixed timer runs beside it on the same traffic, so the two can be compared.

**Live demo:** [DEMO_URL](https://adaptive-traffic-corridor-jo47.onrender.com/)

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
