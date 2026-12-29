# Adaptive Traffic Corridor: Master Project Plan

This file is the single source of truth. Any change to behaviour is made here first, then in code. Numbers marked in the config table are starting values to tune, not measured results.

**Contents:** 1 Goal and scope · 2 Requirements · 3 Tech stack · 4 Folder structure · 5 Road network · 6 Architecture · 7 Simulation model · 8 Signal control · 9 Baseline and benchmarks · 10 Data model · 11 API and WebSocket · 12 3D frontend · 13 Testing · 14 Roadmap · 15 Running and configuration · 16 Demo and interview notes · 17 Rules for AI assistants

---

## 1. Goal and scope

**Problem.** Fixed-timer signals give green to empty lanes and keep sending vehicles into roads that are already full (spillback), which locks up junctions.

**Solution.** A real-time simulation of a 3x3 grid (9 junctions) controlled by Max-Pressure, with a spillback guard and ambulance priority, compared against a tuned fixed timer on identical traffic, and shown in low-poly 3D.

**In scope:** 9 junctions in a 3x3 grid, left-hand (Indian) traffic, cars and ambulances, live controls, stored metrics, Docker setup.

**Out of scope for v1:** pedestrians, two-wheelers, lane changing, collision physics, real cameras or hardware, reinforcement learning. This is a simulation, not a road-ready safety system.

## 2. Requirements

| ID | Requirement | Verified by |
|---|---|---|
| R1 | 9 junctions in a 3x3 grid, each with 4 approaches and working signals | test_network |
| R2 | All junctions run simultaneously on one clock | test_engine |
| R3 | Conflicting movements are never green together | test_safety |
| R4 | Every green ends with yellow, then all-red | test_signal_fsm |
| R5 | Max-Pressure picks phases from queue lengths | test_max_pressure |
| R6 | A movement into a blocked lane gets no green on its account | test_spillback |
| R7 | Ambulance phase is green within 6 s of the request (one ambulance) | test_preemption |
| R8 | A phase with demand and open exit waits at most 150 s (no preemption) | test_starvation |
| R9 | Adaptive and fixed runs receive identical vehicles | test_determinism |
| R10 | 3D view shows cars, ambulances, signal colours and blocked lanes | manual checklist |
| R11 | UI controls: start, pause, reset, rush hour, block J5, ambulance | API tests + manual |
| R12 | Metrics stored and charted: adaptive vs fixed | test_metrics + manual |
| R13 | `docker compose up` starts everything | fresh-clone test |

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| Engine and API | Python 3.11+, FastAPI, Uvicorn, Pydantic v2 | Async, native WebSockets |
| Live state | In-process Python objects | One process owns the simulation, so no network hop |
| Storage | PostgreSQL, SQLAlchemy 2 async, asyncpg | Run history and benchmarks |
| Frontend | React, TypeScript, Vite | Typed UI |
| 3D | Three.js, @react-three/fiber, @react-three/drei | Procedural low-poly meshes, instancing |
| UI and charts | Plain CSS, hand-written SVG chart | No extra dependencies |
| Tests | pytest, pytest-asyncio, Vitest | Engine and coordinate maths |
| Infra | Docker, Docker Compose | One-command start |

Redis is deliberately left out of v1. Add it only if the engine and API become separate processes or several API instances must share state.

## 4. Folder structure

```text
adaptive-traffic-corridor/
├── PROJECT_PLAN.md
├── README.md
├── docker-compose.yml
├── .env.example
├── backend/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── app/
│   │   ├── main.py                 # app, lifespan, routers
│   │   ├── core/config.py          # all tunables (section 15)
│   │   ├── simulation/             # pure Python: no FastAPI or DB imports
│   │   │   ├── domain.py           # Vehicle, Lane, Phase, Junction
│   │   │   ├── network.py          # builds the 3x3 grid
│   │   │   ├── spawner.py          # seeded arrivals and routes
│   │   │   ├── signal_fsm.py       # GREEN, YELLOW, ALL_RED
│   │   │   ├── max_pressure.py
│   │   │   ├── fixed_timer.py
│   │   │   ├── preemption.py
│   │   │   ├── metrics.py
│   │   │   └── engine.py           # World and DualWorldRunner
│   │   ├── api/routes.py
│   │   ├── api/websocket.py
│   │   ├── schemas/messages.py
│   │   └── db/{session,models,writer}.py
│   ├── pytest.ini
│   ├── scripts/run_console.py      # Phase 1 console runner
│   ├── scripts/benchmark.py        # headless multi-seed runs
│   └── tests/
├── frontend/
│   ├── Dockerfile                  # Phase 5
│   ├── package.json, tsconfig.json, vite.config.ts, index.html
│   └── src/
│       ├── App.tsx, main.tsx, api.ts, styles.css
│       ├── types/simulation.ts
│       ├── hooks/useTrafficSocket.ts
│       ├── store/simStore.ts
│       ├── utils/{coordinates,layout,motion,textures}.ts and tests
│       └── components/
│           ├── scene/{TrafficScene,CameraRig,Sky,Roads,Cityscape,Gantries,Vehicles,vehicleModels,SpillbackOverlay,Instances,Stats}
│           └── hud/{Panel,GridRadar}.tsx
└── docs/{benchmarks.md, interview-notes.md}
```

## 5. Road network

```text
          N1          N2          N3
          |           |           |
 W1 ---- J1 -------- J2 -------- J3 ---- E1
          |           |           |
 W2 ---- J4 -------- J5 -------- J6 ---- E2
          |           |           |
 W3 ---- J7 -------- J8 -------- J9 ---- E3
          |           |           |
          S1          S2          S3
```

- Junctions are numbered row by row. J5 is the centre.
- Vehicles enter and leave at 12 boundary points: W1-W3, E1-E3, N1-N3, S1-S3.
- Each approach has two queues: **TL** (through + left) and **R** (right turn). That gives 8 signalled lanes per junction, 72 in total.
- Internal links: 12 road segments, both directions (24 directed links, 48 lanes), each 210 m and 30 vehicles per lane.
- Boundary entry links: 12 (24 lanes), each 140 m and 20 vehicles per lane (7 m per vehicle).
- Cruise speed 10 m/s: 21 s on internal links, 14 s on boundary links.
- The network is generated from `ROWS` and `COLS`, so the controller has no hard-coded junction names.

### Signal phases (same at every junction)

| Phase | Green movements |
|---|---|
| P1 EW_TL | East and west approaches: through and left |
| P2 EW_R | East and west approaches: right turns |
| P3 NS_TL | North and south approaches: through and left |
| P4 NS_R | North and south approaches: right turns |

## 6. Architecture

```mermaid
flowchart LR
    S["Seeded spawner"] --> A["Adaptive world"]
    S --> F["Fixed-timer world"]
    A --> R["Dual-world runner"]
    F --> R
    R --> H["WebSocket hub"]
    R --> Q["Metrics queue"]
    Q --> D[("PostgreSQL")]
    H --> UI["3D scene and HUD"]
    UI -->|"REST commands"| API["FastAPI routes"]
    API -->|"command queue"| R
    UI -->|"history request"| API
    API --> D
```

Rules:
- Simulation state changes only on the event loop. Command handlers run between ticks and apply each command to both worlds.
- Database writes are batched every 5 s in a separate task. A database outage must not stop the simulation.
- A slow WebSocket client gets only the latest snapshot; old ones are dropped.
- Run one Uvicorn worker, otherwise each worker has its own simulation.

### Command flow

```mermaid
sequenceDiagram
    participant U as User
    participant API as FastAPI
    participant R as Runner
    participant UI as 3D UI
    U->>API: POST /api/chaos/ambulance
    API->>R: enqueue command
    API-->>U: 202 Accepted
    R->>R: apply to both worlds on next tick
    R->>UI: snapshot with ambulance and preemption
```

## 7. Simulation model

One tick is 1 simulated second.

```mermaid
flowchart TD
    A["Apply queued commands"] --> B["Generate arrivals"]
    B --> C["Move vehicles along links"]
    C --> D["Update blocked flags and preemption requests"]
    D --> E["Controllers choose phases"]
    E --> F["Advance signal state machines"]
    F --> G["Discharge queued vehicles on green"]
    G --> H["Update metrics"]
    H --> I["Publish snapshot"]
```

- **Vehicle:** `id, type, route[], lane_id, position_m, state (backlog, moving, queued, done), spawn_t, stopped_s`.
- **Arrivals:** each boundary entry creates at most one vehicle per tick, with probability equal to its rate. The full route, including every turn, is drawn at spawn. A route that would visit a junction twice is redrawn, so vehicles cannot circle the grid.
- **Backlog:** if the entry lane is full, the vehicle waits off-map and still counts as delayed. It is never discarded.
- **Queueing:** a vehicle moves for the link's travel time, then joins the queue (first in, first out). Queued and moving vehicles both occupy capacity.
- **Discharge:** 0.5 vehicles per second per green lane (one every 2 s).
- **Hard capacity:** a vehicle never enters a full lane, whatever the signal shows.
- **Determinism:** each world gets its own copy of the same arrival stream. Controllers use no random numbers.

### Default demand

| Entry | Normal (veh/s) | Rush hour (eastbound) |
|---|---|---|
| W1, W2, W3 | 0.12 | 0.22 |
| E1, E2, E3 | 0.12 | 0.12 |
| N1-N3, S1-S3 | 0.12 | 0.12 |

Turn ratios: through 0.70, left 0.15, right 0.15. A route ends when it reaches a boundary. These are starting values: check in Phase 1 that normal demand does not grow queues without limit.

## 8. Signal control

### 8.1 Safety state machine

```mermaid
stateDiagram-v2
    [*] --> GREEN
    GREEN --> YELLOW: switch requested
    YELLOW --> ALL_RED: after 3 s
    ALL_RED --> GREEN: after 2 s, next phase
```

No controller can set a light directly. It only requests a phase. Vehicles discharge only during GREEN. An ambulance request that arrives during YELLOW or ALL_RED replaces the pending next phase, so no second clearance is needed.

### 8.2 Max-Pressure

For each incoming lane `l`:

```
w(l) = q(l) - sum over downstream lanes n of r(l,n) * q(n)
P(phase) = sum over eligible lanes l in the phase of s(l) * w(l)
```

`q` = queued vehicles, `r` = configured share of `l` that goes to `n` (exits count as q = 0), `s` = saturation flow. Each lane's queue is counted once.

### 8.3 Spillback guard

- A lane becomes **blocked** at 85% occupancy and clears below 70%. The gap stops flickering.
- Lane `l` is not eligible if the vehicle at its head is headed into a blocked lane (the simulation assumes this is detectable).

### 8.4 Decision rules, in priority order

1. **Preemption:** an active ambulance request selects its phase. Minimum green is skipped; yellow and all-red are not.
2. **Minimum green:** hold until 10 s.
3. **Starvation:** a phase with demand that has waited 120 s or more goes next (longest wait first).
4. **Maximum green:** at 60 s, switch to the highest-pressure other phase if one has eligible demand.
5. **Max-Pressure:** every 5 s, pick the highest pressure among phases with demand. The current phase gets a bonus of 10 (`switch_margin`), and ties keep it.
6. **Nothing eligible:** keep the current phase.

The code of record is `backend/app/simulation/max_pressure.py`; the values are in `backend/app/core/config.py`.

### 8.5 Ambulance priority

- A junction receives a request when the ambulance enters the lane leading to it.
- The request clears when the ambulance crosses the stop line, or after 60 s.
- Two requests at one junction are served oldest first.
- A blocked exit or a queue ahead can still delay the ambulance, even with a green.

### 8.6 Grid gridlock

In a grid, full roads can block each other in a loop, so that no vehicle can move. The spillback guard lowers this risk but cannot rule it out.

- **Detect:** vehicles are queued, and no vehicle in a loop of full lanes has been able to discharge for 60 s.
- **Report:** log a `GRIDLOCK` event, highlight the lanes and count it in benchmarks.
- **Do not hide it:** no teleporting or removing vehicles. The user can reset the run.
- R8 applies only while the phase has an open exit, so it does not promise recovery from gridlock.

## 9. Baseline and benchmarks

**Fixed timer.** Order P1 to P4, greens 30 / 10 / 30 / 10 s, plus 5 s clearance each (100 s cycle). Eastbound offsets by column: 0 / 21 / 42 s. Tune these before comparing: beating a badly set timer proves nothing.

**Metrics**

| Metric | Definition |
|---|---|
| Mean delay | (stopped seconds + backlog seconds) / vehicles generated |
| Throughput | Vehicles that finished their route |
| Max queue | Longest lane queue in the window |
| Blocked time | Lane-seconds spent blocked |
| Gridlock count | Gridlock events per run |
| Ambulance time | Actual travel time minus free-flow time |

**Method.** 300 s warm-up, then 3600 s measured, 30 seeds per scenario, both controllers on the same seeds. Scenarios: normal, rush hour, J5 blocked for 120 s, ambulance. Report mean and 95% confidence interval of the paired difference. Also run Max-Pressure with the spillback guard off to show what the guard adds. Report losses too.

## 10. Data model

```mermaid
erDiagram
    SIMULATION_RUN ||--o{ TICK_METRIC : records
    SIMULATION_RUN ||--o{ EVENT : logs
    SIMULATION_RUN {
        uuid id
        int seed
        json config
        timestamp started_at
    }
    TICK_METRIC {
        uuid run_id
        int tick
        string mode
        int total_queue
        int finished
        float mean_delay_s
    }
    EVENT {
        uuid run_id
        int tick
        string type
        json payload
    }
```

`mode` is `adaptive` or `fixed`. Index `(run_id, mode, tick)`. Network layout lives in config, not in the database.

## 11. API and WebSocket

| Method | Path | Body |
|---|---|---|
| POST | /api/sim/start | none |
| POST | /api/sim/pause | none |
| POST | /api/sim/reset | `{"seed": 42}` |
| POST | /api/sim/speed | `{"speed": 1}` (1, 2 or 4; changes playback only) |
| POST | /api/chaos/rush-hour | `{"direction": "EB", "duration_s": 120}` (EB, WB, NB or SB; the fixed timer has a rush plan for EB only) |
| POST | /api/chaos/block-junction | `{"junction_id": "J5", "direction": "EB", "duration_s": 120}` |
| POST | /api/chaos/ambulance | `{"entry": "W2", "exit": "E2"}` |
| GET | /api/metrics/history | query: `run_id`, `from_tick` |
| GET | /api/network | lane geometry for the 3D scene |
| GET | /health | none |

Commands return `202`; bad input returns `422`. "Block junction" means that junction stops discharging in that direction.

`WS /ws/simulation?world=adaptive` sends one snapshot per second. Metrics for both worlds are always included.

```json
{
  "tick": 120,
  "run_id": "uuid",
  "world": "adaptive",
  "junctions": [{"id": "J1", "phase": "EW_TL", "signal": "GREEN",
                 "elapsed_s": 15, "reason": "MAX_PRESSURE",
                 "phases": [{"phase": "EW_TL", "queue": 6, "pressure": 4.5,
                             "waiting_s": 0, "held": false}],
                 "log": []}],
  "lanes": [{"id": "J4_J5_TL", "queue": 6, "occupancy": 0.27, "blocked": false}],
  "vehicles": [{"id": 481, "type": "car", "lane": "J4_J5_TL",
                "pos_m": 84.0, "state": "moving"}],
  "metrics": {"adaptive": {"mean_delay_s": 0, "throughput": 0},
              "fixed": {"mean_delay_s": 0, "throughput": 0}}
}
```

Metric zeros are placeholders for the shape only. `log` holds the last five phase switches of a junction (`tick`, `from_phase`, `to_phase`, `reason`, `phases`), newest first; it is empty for the fixed timer, whose `pressure` is `null`.

## 12. 3D frontend

- **Layout:** third-person street view (about 73% of the width) and a side panel.
- **Camera:** behind the traffic approaching one junction (J5 eastbound by default). Flies to any junction and direction; limited drag and zoom.
- **Side panel:** run controls, mode toggle, chaos buttons, delay comparison, clickable top-down grid map (signals, queue bars, camera), junction and direction selectors, FPS.
- **Decision panel:** over the street view, top left. Phase, reason, waiting cars and pressure per phase, and the last five switches of the watched junction.
- **Delay chart:** plain SVG under the comparison, one point every 5 ticks, last 1200 ticks.
- **Road:** three painted lanes per direction, raised median, dashed dividers, double centre lines, zebra crossings, black-and-yellow kerbs. Traffic drives on the **left**. The through/left queue is spread over two painted lanes.
- **Signals:** overhead gantries with three-lamp heads for through and right turn, junction name boards, coloured light on the road.
- **Vehicles:** instanced procedural sedans, hatchbacks, auto-rickshaws, buses and ambulances. Autos and buses are looks only.
- **Spacing:** drawn positions are pushed back so vehicles never overlap in a lane, and never reverse.
- **Atmosphere:** dusk sky dome, fog, lit buildings, trees, streetlights. No shadows, no bloom, no downloaded assets.
- **Spillback:** glowing strip at kerb and crossing of full lanes; barricade where a junction is blocked.
- **Target:** 45+ FPS on an integrated GPU. Measure it before quoting it.

## 13. Testing

| Test | Checks |
|---|---|
| test_network | 9 junctions, 72 signalled lanes, every route reaches an exit with no repeated junction |
| test_safety | No conflicting greens across long random runs |
| test_signal_fsm | Order and timing of green, yellow, all-red |
| test_max_pressure | Hand-worked pressure values, ties, min and max green |
| test_spillback | Block at 85%, release below 70%, no capacity overflow |
| test_preemption | Green within 6 s, two ambulances, timeout |
| test_starvation | No wait above 150 s under heavy one-sided load |
| test_gridlock | A forced loop of full lanes is detected and logged |
| test_determinism | Same seed gives same vehicles and same results |
| test_conservation | Generated = backlog + in network + finished |
| test_metrics, test_api | Formulas, validation, commands applied to both worlds |
| test_explain | Queue and pressure per phase, decision log, reading changes nothing |
| history.test.ts | Chart sampling, length limit, restart |
| coordinates.test.ts | Lane position maps to correct left-hand side |
| layout.test.ts | Vehicles never overlap or reverse |
| motion.test.ts | Interpolation never reverses and crosses junctions without jumps |

## 14. Roadmap

Each phase ends with a working, committed result. Do not start the next one until its exit check passes.

**Phase 1: Engine (no web)**
- [ ] domain, network, spawner
- [ ] signal state machine, fixed timer, engine
- [ ] metrics, gridlock detection and console runner
- Exit: determinism, conservation and safety tests pass

**Phase 2: Adaptive control**
- [ ] Max-Pressure, spillback guard, starvation rule, preemption
- [ ] benchmark.py and first results in docs/benchmarks.md
- Exit: R3 to R9 pass

**Phase 3: API and storage**
- [ ] runner loop, REST, WebSocket
- [ ] PostgreSQL models and batch writer, Docker Compose
- Exit: commands work from the API docs page and history is saved

**Phase 4: 3D scene**
- [ ] roads, signals, instanced vehicles, interpolation
- [ ] ambulance and spillback overlay
- Exit: R10 checklist passes

**Phase 5: HUD**
- [ ] controls, delay chart, decision panel
- Exit: the panel and chart work in both modes

**Phase 6: Deploy and release**
- [ ] one container for page and API, free Render deployment
- [ ] README, demo video, fresh-clone test
- Exit: the public link runs the simulation

**Phase 7: Camera input for one junction**
- [ ] count vehicles per approach from recorded footage; feed them as arrivals to one junction, the other eight stay simulated
- [ ] measure counting accuracy against a manual count
- Exit: measured accuracy is documented; no delay gain is claimed without a benchmark

## 15. Running and configuration

```bash
docker compose up -d --build   # app and API on :8000
cd frontend && npm run dev     # development UI on :5173
cd backend && python -m pytest -q
```

Deployment: the root `Dockerfile` builds one image; `render.yaml` runs it on Render's free plan with a temporary SQLite database. `STATIC_DIR` points at the built frontend.

| Setting | Default |
|---|---|
| TICK_SECONDS | 1 |
| SIM_SPEED | 1.0 |
| DECISION_INTERVAL_S | 5 |
| MIN_GREEN_S / MAX_GREEN_S | 10 / 60 |
| MAX_WAIT_S | 120 (trigger; 150 is a target, not a guarantee) |
| SWITCH_MARGIN | 10.0 |
| YELLOW_S / ALL_RED_S | 3 / 2 |
| BLOCK_AT / CLEAR_AT | 0.85 / 0.70 |
| SATURATION_VPS | 0.5 |
| PREEMPT_TIMEOUT_S | 60 |
| ROWS / COLS | 3 / 3 |
| GRIDLOCK_AFTER_S | 60 |
| SEED | 42 |
| DATABASE_URL | postgresql+asyncpg://traffic:traffic@db:5432/traffic |
| VITE_API_URL | dev: http://localhost:8000; built app: its own address |

## 16. Demo and interview notes

**60-second demo:** normal traffic, then rush hour, then block J5 and watch J4 hold back, then send an ambulance, then show the benchmark chart.

**Questions to prepare**
- Why Max-Pressure and not shortest path? Signal control is a queue-balancing problem, not a routing problem.
- What does the guard add? Show the guard on/off benchmark.
- Where can it fail? Wrong sensor counts, gridlock across several junctions, demand above capacity.
- Why no Redis? One process owns the state.
- Does it create green waves? Not by design. Max-Pressure is local; coordinated offsets are a possible extension.

**Resume line (fill only with measured numbers):** "Built a 9-junction adaptive signal simulator (FastAPI, Three.js) that changed mean delay by X% vs a tuned fixed timer over 30 seeds."

**Later extensions:** larger grids, camera-based counting with YOLO, reinforcement learning controller.

## 17. Rules for AI assistants

1. Read this whole file before writing code.
2. Build one phase at a time and give complete, runnable files.
3. Keep `simulation/` free of web and database code.
4. Name the requirement IDs each change covers, and add its tests.
5. If code must differ from this plan, say so and update the plan first.
6. Never invent benchmark numbers.
