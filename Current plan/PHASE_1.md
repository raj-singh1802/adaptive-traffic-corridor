# Phase 1: Simulation engine with fixed-timer signals

Pure Python. No FastAPI, database, frontend, Max-Pressure or ambulance in this phase.

## Part A: Steps for you

1. Install Python 3.11+, git and opencode.
2. In the project root, keep `AGENTS.md` and `.gitignore`. Keep `PROJECT_PLAN.md` and `PHASE_1.md` in `Current plan/`.
   ```bash
   git init                         # skip if already done
   python -m venv .venv
   source .venv/bin/activate        # Windows: .venv\Scripts\activate
   ```
3. Commit these files, so every later change shows in `git diff`.
4. Start `opencode` in the folder, in the same activated environment.
5. Select the **Plan** agent and paste the prompt from Part C. Read its plan. It must list only the files in B1.
6. Switch to the **Build** agent and reply: `Approved. Implement the steps in B9 in order.`
7. When it stops with a question, decide the answer (or bring it back to this chat).
8. Run the checks yourself:
   ```bash
   cd backend
   pip install -r requirements.txt
   pytest -v
   python -m scripts.run_console --seed 42 --ticks 600
   python -m scripts.run_console --seed 42 --ticks 3600
   git status
   ```
9. Compare the output with B8, then commit.

## Part B: Specification

### B1. Files (create exactly these, under `backend/`)

```text
requirements.txt        only: pytest
pytest.ini              pythonpath = .  and  testpaths = tests
app/__init__.py
app/core/__init__.py
app/core/config.py
app/simulation/__init__.py
app/simulation/{domain,network,spawner,signal_fsm,fixed_timer,metrics,engine}.py
scripts/__init__.py
scripts/run_console.py
tests/{test_network,test_signal_fsm,test_fixed_timer,test_engine,test_safety,test_gridlock,test_determinism,test_conservation,test_metrics}.py
```
The root `.gitignore` already exists: do not create or change it. Standard library only, apart from pytest.

### B2. config.py
A frozen dataclass `Config`:

| Field | Value |
|---|---|
| rows, cols | 3, 3 |
| internal_length_m, internal_capacity | 210, 30 |
| entry_length_m, entry_capacity | 140, 20 |
| speed_mps | 10 |
| arrival_rate | 0.12 |
| p_through, p_left | 0.70, 0.15 (right is the rest) |
| yellow_s, all_red_s | 3, 2 |
| saturation_vps | 0.5 |
| block_at, clear_at | 0.85, 0.70 |
| gridlock_after_s | 60 |
| fixed_greens | (30, 10, 30, 10) |
| fixed_offsets | (0, 21, 42), one per column |

### B3. domain.py and network.py

Dataclasses:
- `Vehicle(id:int, route:tuple[str,...], spawn_t:int, type:str="car", route_index:int=0, ticks_on_lane:int=0, stopped_s:int=0)`
- `Lane(id, junction_id, side, kind, length_m, capacity, moving:list, queue:deque, backlog:deque, credit:float=0.0, blocked:bool=False)`; property `occupancy_count = len(moving)+len(queue)`
- `Junction(id, row, col, phases:dict[str, tuple[str,...]])`
- `Network(junctions:dict, lanes:dict)`

`build_network(cfg) -> Network`:
- Junction ids `J{row*cols+col+1}`; row 0 is north.
- `side` is the side the vehicle arrives FROM: N, E, S, W. `kind` is TL or R.
- Lane id: `{upstream}_{junction}_{kind}`. Upstream is the neighbour junction, or a boundary name: `N{col+1}`, `S{col+1}`, `W{row+1}`, `E{row+1}`. Examples: `W1_J1_TL`, `J4_J5_R`.
- `lanes` insertion order (used everywhere for iteration): J1..J9, then side N, E, S, W, then TL, R.
- Phases, in this order: `EW_TL` (E and W, TL), `EW_R`, `NS_TL`, `NS_R`.

### B4. spawner.py

`Spawner(cfg, seed)` with `step(t) -> list[tuple[int, tuple[str,...]]]` (vehicle id, route).
- One `random.Random(seed)`.
- Each tick, visit entries in this order: W1 W2 W3 E1 E2 E3 N1 N2 N3 S1 S2 S3. For each, `u = rng.random()`; a vehicle is created if `u < arrival_rate`. Ids start at 1.
- Entry points: `Wi` -> row i-1, col 0, heading E. `Ei` -> row i-1, col 2, heading W. `Ni` -> row 0, col i-1, heading S. `Si` -> row 2, col i-1, heading N.
- Route: at each junction draw `u = rng.random()`: through if `u < 0.70`, left if `u < 0.85`, else right. Left-hand traffic: left of E is N, of N is W, of W is S, of S is E. Right is the reverse mapping.
- The lane at that junction is `R` for a right turn, else `TL`.
- Stop when the next step leaves the grid.
- If the next junction was already visited, discard the route and redraw it from the entry, continuing the same rng. Do not draw a turn at the repeated junction.

### B5. signal_fsm.py and fixed_timer.py

`Signal` fields: `state="GREEN"`, `phase="EW_TL"`, `pending=None`, `elapsed=-1`. `step(requested)`:
- GREEN: if `requested != phase`: state=YELLOW, pending=requested, elapsed=0. Otherwise elapsed += 1.
- YELLOW: elapsed += 1; if elapsed >= 3: state=ALL_RED, elapsed=0.
- ALL_RED: elapsed += 1; if elapsed >= 2: state=GREEN, phase=pending, pending=None, elapsed=0.
- Requests are ignored during YELLOW and ALL_RED.
- Property `green_ticks = elapsed + 1` when GREEN, else 0.

`FixedTimer(cfg)` with `requested_phase(junction, signal, t) -> str`:
- `p = (t - fixed_offsets[junction.col]) % 100`
- Return `EW_R` if 30 <= p < 45; `NS_TL` if 45 <= p < 80; `NS_R` if 80 <= p < 95; otherwise `EW_TL`.
- Result: greens start at p = 0, 35, 50, 85. A switch in the first ticks for offset columns is expected.

### B6. engine.py

`World(cfg, controller)` builds its own network and one `Signal` per junction.
`World.step(t, arrivals)` does this, in this order:
1. For each arrival, create a new `Vehicle` and append it to the backlog of its first lane.
2. In lane order: while the lane has a backlog and `occupancy_count < capacity`, move the front vehicle to `moving`, `ticks_on_lane = 0`.
3. In lane order: each moving vehicle gets `ticks_on_lane += 1`; if `>= ceil(length_m / speed_mps)` it joins the back of `queue`, keeping list order.
4. For each junction: `signal.step(controller.requested_phase(junction, signal, t))`.
5. In lane order: if the lane is not green or its queue is empty, `credit = 0`. Otherwise `credit = min(1.0, credit + saturation_vps)`. If `credit >= 1`, take the head vehicle:
   - on its last lane: remove it, count it finished, `credit -= 1`;
   - else, if the next lane has space: move it there (`route_index += 1`, `ticks_on_lane = 0`, into `moving`), `credit -= 1`;
   - else leave it.
   A lane is green only when its junction signal is GREEN and the lane is in the current phase.
6. Update blocked flags: set at occupancy >= 0.85 of capacity, clear below 0.70.
7. Update metrics and gridlock detection (B7).

`DualWorldRunner(cfg, seed, controller_a, controller_b)` with `step()`: one Spawner, one tick counter starting at 0, the same arrivals passed to both worlds. The worlds share no mutable objects.

### B7. metrics.py

`summary()` returns a dict with exactly these keys:
- `generated`, `finished`
- `in_network`: vehicles in all `moving` and `queue`
- `backlog`: vehicles in all backlogs
- `mean_delay_s`: total stopped seconds / generated, rounded to 2 decimals (0 if none). Each tick, every queued or backlogged vehicle adds 1 to its `stopped_s` and to the total.
- `max_queue`: longest `queue` seen at the end of any tick
- `blocked_lane_seconds`: each tick add the number of blocked lanes
- `gridlock_count`

Gridlock: each tick build edges `L -> M` for every lane L that is full, has a queued head vehicle, and whose head's next lane M is also full. If these edges contain a cycle for `gridlock_after_s` consecutive ticks, add 1 to `gridlock_count` and append `{"type":"GRIDLOCK","tick":t,"lanes":[...]}` to `world.events`. Count once until the cycle disappears.

`run_console.py`: arguments `--seed` (default 42), `--ticks` (default 3600). Runs one World with FixedTimer and a Spawner, prints `summary()` as JSON.

Clarifications:
- `World.summary()` returns the dict; the metrics and gridlock logic live in `metrics.py`. `World.events` is a list.
- A lane is full when occupancy_count >= capacity. Count gridlock once per unbroken run of ticks with a cycle; reset when there is none.
- The event lists one cycle's lane ids in edge order, starting from the lane that comes first in `network.lanes`. With several cycles, report only the first found in that order.
- `test_safety.py` also has a second test: over 2000 ticks, any lane that loses a vehicle (compare vehicle ids in `moving` + `queue` before and after `step`) must be GREEN and in its junction's current phase.

### B8. Tests and expected values

| Test file | Must assert |
|---|---|
| test_network | 9 junctions; 72 lanes (48 internal of 30, 24 entry of 20); 4 phases per junction covering all 8 lanes once; 500 generated routes never repeat a junction and each next lane starts where the previous one ends |
| test_signal_fsm | Exactly 3 ticks YELLOW then 2 ALL_RED; requests during clearance ignored |
| test_fixed_timer | For column 0, ticks 0-99: green counts 30, 10, 30, 10 in phase order |
| test_engine | One vehicle: queues after ceil(length/10) ticks; does not leave on red; full next lane holds it; blocked flag sets at 0.85 and clears below 0.70 |
| test_safety | 2000 ticks: green lanes at each junction always belong to one phase; no lane exceeds capacity |
| test_gridlock | Fill `J1_J2_R`, `J2_J5_R`, `J5_J4_R`, `J4_J1_R` each with 30 queued vehicles routed to the next lane in that loop; no arrivals; `gridlock_count` is 0 after 59 ticks, 1 after 60, still 1 after 200 |
| test_determinism | Same seed, two runs, identical summary; DualWorldRunner with two FixedTimers gives identical summaries |
| test_conservation | Every 100 ticks: generated = finished + in_network + backlog |
| test_metrics | Hand-built case checks each key |

Reference output of `run_console --seed 42`:

| Key | 600 ticks | 3600 ticks |
|---|---|---|
| generated | 881 | 5253 |
| finished | 658 | 4999 |
| in_network | 223 | 254 |
| backlog | 0 | 0 |
| mean_delay_s | 80.04 | 97.16 |
| max_queue | 14 | 16 |
| blocked_lane_seconds | 0 | 0 |
| gridlock_count | 0 | 0 |

A mismatch means the code differs from this spec. Report it; do not tune code or config to force the numbers.

### B9. Implementation order (run the named tests after each)
1. Project files and config
2. domain, network -> test_network (lane and junction checks)
3. spawner -> test_network (route checks)
4. signal_fsm, fixed_timer -> their tests
5. engine -> test_engine, test_safety
6. metrics and gridlock -> test_metrics, test_gridlock
7. runner and console script -> test_determinism, test_conservation, full suite, both reference runs

## Part C: Prompt for opencode

```text
Before implementing anything, read AGENTS.md and every file in the
"Current plan/" folder completely. Read the folder again at the start of
each step, because I update it between steps.

Task: implement Phase 1 exactly as written in Current plan/PHASE_1.md, Part B.

Strict constraints:
- Do not use your own design, ideas, improvements or alternative algorithms.
- Create only the files in B1, with the names, fields, signatures, order of
  operations and values given. Private helper functions inside those files are
  allowed only if they do not change behaviour.
- No new dependencies. No Phase 2+ work (no Max-Pressure, preemption, API,
  database or frontend).
- Follow the order in B9 and run the tests named for each step.
- If you hit ANY issue (ambiguity, missing detail, contradiction, error, failed
  test, or output differing from B8), STOP immediately. Do not solve it yourself.
  Tell me: the problem, exact error output, file and line, likely cause, and up
  to two options. Then ask me which to implement and wait.
- Never edit tests or expected values to force a pass.

First, reply with only your plan: the files you will create, the order, and any
questions about the spec. Do not write files until I reply "Approved".

When finished, and also each time you stop, end with this summary:
1. Files created (path and one-line purpose)
2. Files modified (what changed and why)
3. Commands run and their real output
4. Test results (passed / failed / not run)
5. Reference run output next to the B8 values
6. Deviations from PHASE_1.md (write "None" if none)
7. Open questions waiting for my decision
```