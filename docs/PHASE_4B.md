# Phase 4B: twilight city view

Replaces the Phase 4 look with a third-person street view and a side panel with a top-down grid.
The backend does not change. This file holds every frontend source file, so it works whether or
not you have already applied Phase 4. Use this **instead of** PHASE_4.md.

## What is different from your request

| Item | What you get |
|---|---|
| 3 lanes per direction | Painted and driven on. The simulation still has two queues per approach: right-turn (lane next to the median) and through/left (spread over the other two) |
| Buses and auto-rickshaws | Looks only. Each counts as one car in the simulation |
| Cars leaving the grid | They drive off along an estimated path; the backend sends no exit positions |
| Bloom | Not used, to avoid a new dependency and GPU cost. Glows are faked with soft sprites |
| Smooth 60 FPS | **Not measured.** My headless browser has no GPU. The scene uses about 70 to 80 draw calls; check FPS on your laptop |
| Turning in junctions | Cars never overlap within a lane, but two turning cars can briefly cross inside a junction |
| Signals at the watched junction | The gantry just in front of the camera, facing away, is hidden so it does not block the view |

## Part A: your steps

1. `node --version` must be **22.12 or newer**.
2. Save this file as `Current plan\PHASE_4B.md`, replace `Current plan\PROJECT_PLAN.md`, and move `PHASE_3.md` and `PHASE_4.md` (if present) to `docs\`.
3. Remove the files this phase no longer uses, and any empty placeholders:
```powershell
$old = "Ambulance","SignalPole","JunctionLabel" | ForEach-Object { "frontend/src/components/scene/$_.tsx" }
git rm --ignore-unmatch $old
Remove-Item $old -ErrorAction SilentlyContinue
Get-ChildItem .\frontend -Recurse -File | Where-Object { $_.Length -eq 0 -and $_.FullName -notmatch 'node_modules' } | Select-Object FullName
```
If that list shows only placeholders, delete them:
```powershell
Get-ChildItem .\frontend -Recurse -File | Where-Object { $_.Length -eq 0 -and $_.FullName -notmatch 'node_modules' } | Remove-Item
```
4. Commit:
```powershell
git add "Current plan" docs
git commit -m "docs: start phase 4b"
git push
```
5. New opencode session in Plan mode, with the prompt from Part C.

## Part B: implementation

Run `npm` commands from `frontend/`.

### Step 1: setup, geometry, layout and motion

**`frontend/package.json`** (create or replace the whole file with this)

```json
{
  "name": "traffic-frontend",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc --noEmit && vite build",
    "test": "vitest run"
  },
  "dependencies": {
    "@react-three/drei": "10.7.9",
    "@react-three/fiber": "9.8.2",
    "react": "19.3.1",
    "react-dom": "19.3.1",
    "three": "0.182.0"
  },
  "devDependencies": {
    "@types/react": "19.3.4",
    "@types/react-dom": "19.3.0",
    "@types/three": "0.182.0",
    "@vitejs/plugin-react": "6.4.0",
    "typescript": "5.9.3",
    "vite": "8.4.6",
    "vitest": "5.1.2"
  }
}
```

**`frontend/tsconfig.json`** (create or replace the whole file with this)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noEmit": true,
    "isolatedModules": true,
    "moduleDetection": "force",
    "skipLibCheck": true,
    "types": ["vite/client"]
  },
  "include": ["src"]
}
```

**`frontend/vite.config.ts`** (create or replace the whole file with this)

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  css: { postcss: {} },
  server: { port: 5173, strictPort: true },
});
```

**`frontend/index.html`** (create or replace the whole file with this)

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Adaptive Traffic Corridor</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

**`frontend/src/types/simulation.ts`** (create or replace the whole file with this)

```ts
export type WorldName = "adaptive" | "fixed";
export type Side = "N" | "E" | "S" | "W";
export type LaneKind = "TL" | "R";
export type Phase = "EW_TL" | "EW_R" | "NS_TL" | "NS_R";
export type SignalState = "GREEN" | "YELLOW" | "ALL_RED";

export interface NetworkJunction {
  id: string;
  row: number;
  col: number;
}

export interface NetworkLane {
  id: string;
  from: string;
  to: string;
  side: Side;
  kind: LaneKind;
  length_m: number;
  capacity: number;
}

export interface Network {
  junctions: NetworkJunction[];
  lanes: NetworkLane[];
}

export interface JunctionState {
  id: string;
  phase: Phase;
  signal: SignalState;
  elapsed_s: number;
  reason: string;
}

export interface LaneState {
  id: string;
  queue: number;
  occupancy: number;
  backlog: number;
  blocked: boolean;
}

export interface VehicleState {
  id: number;
  type: "car" | "ambulance";
  lane: string;
  next: string | null;
  pos_m: number;
  state: "moving" | "queued";
}

export interface WorldMetrics {
  mean_delay_s: number;
  throughput: number;
  generated: number;
  backlog: number;
  gridlock_count: number;
}

export interface Snapshot {
  tick: number;
  run_id: string;
  running: boolean;
  world: WorldName;
  junctions: JunctionState[];
  lanes: LaneState[];
  vehicles: VehicleState[];
  metrics: Record<WorldName, WorldMetrics>;
  events: {
    rush_hour_s_left: number;
    block: { junction_id: string; direction: "EB" | "WB" | "NB" | "SB"; s_left: number } | null;
  };
}
```

**`frontend/src/utils/coordinates.ts`** (create or replace the whole file with this)

```ts
import type { LaneKind, Network, NetworkLane, Side } from "../types/simulation";

// World units are metres. x points east, z points south. Traffic keeps left.
export const LINK_LENGTH = 210;
export const ENTRY_LENGTH = 140;
export const JUNCTION_HALF = 20; // centre of a junction to its stop lines
export const SPACING = LINK_LENGTH + 2 * JUNCTION_HALF;
export const MEDIAN_HALF = 1;
export const LANE_WIDTH = 4.5;
export const ROAD_HALF = MEDIAN_HALF + 3 * LANE_WIDTH;
export const EXTENT = SPACING + JUNCTION_HALF + ENTRY_LENGTH;
export const ROAD_LINES = [-SPACING, 0, SPACING];

/** Painted lanes counted from the median: 0 is right-turn, 1 and 2 carry through and left. */
export const laneCentre = (index: number) => MEDIAN_HALF + LANE_WIDTH * (index + 0.5);

/** The simulation has one through/left queue; it is drawn across two painted lanes. */
export const lateralOffset = (kind: LaneKind, sub: 0 | 1) =>
  kind === "R" ? laneCentre(0) : laneCentre(1 + sub);

export interface Point {
  x: number;
  z: number;
}

/** Direction of travel for traffic arriving from each side. */
export const HEADING: Record<Side, Point> = {
  N: { x: 0, z: 1 },
  E: { x: -1, z: 0 },
  S: { x: 0, z: -1 },
  W: { x: 1, z: 0 },
};

/** Unit vector to the driver's left. */
export function leftOf(heading: Point): Point {
  return { x: heading.z, z: -heading.x };
}

/** Rotation about y for a model that faces +x. */
export const angleOf = (dx: number, dz: number) => Math.atan2(-dz, dx);

/** A point given as distance past `origin` along `heading`, and distance to the left of it. */
export function offsetPoint(origin: Point, heading: Point, along: number, lateral: number): Point {
  const left = leftOf(heading);
  return {
    x: origin.x + heading.x * along + left.x * lateral,
    z: origin.z + heading.z * along + left.z * lateral,
  };
}

export function junctionCentre(row: number, col: number): Point {
  return { x: (col - 1) * SPACING, z: (row - 1) * SPACING };
}

export interface LaneGeometry {
  id: string;
  side: Side;
  kind: LaneKind;
  row: number;
  col: number;
  centre: Point;
  heading: Point;
  length: number;
}

export function laneGeometry(lane: NetworkLane, row: number, col: number): LaneGeometry {
  return {
    id: lane.id,
    side: lane.side,
    kind: lane.kind,
    row,
    col,
    centre: junctionCentre(row, col),
    heading: HEADING[lane.side],
    length: lane.length_m,
  };
}

/** `pos` is metres from the start of the lane; `lane.length` is the stop line. */
export function pointOnLane(lane: LaneGeometry, pos: number, lateral: number): Point {
  return offsetPoint(lane.centre, lane.heading, pos - lane.length - JUNCTION_HALF, lateral);
}

export function buildGeometry(network: Network): Map<string, LaneGeometry> {
  const junctions = new Map(network.junctions.map((j) => [j.id, j]));
  return new Map(
    network.lanes.map((lane) => {
      const junction = junctions.get(lane.to)!;
      return [lane.id, laneGeometry(lane, junction.row, junction.col)];
    }),
  );
}
```

**`frontend/src/utils/layout.ts`** (create or replace the whole file with this)

```ts
import type { VehicleState } from "../types/simulation";
import type { LaneGeometry } from "./coordinates";

export type Model = "sedan" | "hatch" | "auto" | "bus" | "ambulance";

export const LENGTH: Record<Model, number> = { sedan: 6, hatch: 5.4, auto: 4.4, bus: 11.5, ambulance: 6.8 };
export const GAP = 1.4;

/** Looks only: the simulation treats every non-ambulance as the same car. */
export function modelOf(vehicle: VehicleState): Model {
  if (vehicle.type === "ambulance") return "ambulance";
  const n = Math.abs(vehicle.id);
  if (n % 15 === 0) return "bus";
  if (n % 5 === 1) return "auto";
  return n % 2 ? "hatch" : "sedan";
}

export interface Placed {
  vehicle: VehicleState;
  model: Model;
  sub: 0 | 1;
  /** Drawn position of the front bumper, metres from the lane start. */
  s: number;
}

/**
 * Turns simulation positions into drawn positions. The simulation spaces queued cars 7 m
 * apart and lets moving cars share a position, so vehicles are pushed back far enough never
 * to overlap, and never move backwards while they stay on a lane.
 */
export function layout(
  vehicles: VehicleState[],
  previous: Map<number, Placed>,
  lanes: Map<string, LaneGeometry>,
): Map<number, Placed> {
  const byLane = new Map<string, VehicleState[]>();
  for (const vehicle of vehicles) {
    if (!lanes.has(vehicle.lane)) continue;
    const list = byLane.get(vehicle.lane);
    if (list) list.push(vehicle);
    else byLane.set(vehicle.lane, [vehicle]);
  }

  const result = new Map<number, Placed>();
  for (const [laneId, list] of byLane) {
    const before = (v: VehicleState) => {
      const old = previous.get(v.id);
      return old && old.vehicle.lane === laneId ? old : undefined;
    };
    list.sort(
      (a, b) =>
        b.pos_m - a.pos_m || (before(b)?.s ?? -1) - (before(a)?.s ?? -1) || Math.abs(a.id) - Math.abs(b.id),
    );
    // The furthest forward the next front bumper may be, per painted lane.
    const limit: [number, number] = [Infinity, Infinity];
    for (const vehicle of list) {
      const model = modelOf(vehicle);
      const old = before(vehicle);
      let sub: 0 | 1 = 0;
      if (lanes.get(laneId)!.kind === "TL") sub = old ? old.sub : limit[0] >= limit[1] ? 0 : 1;
      const s = Math.min(old ? Math.max(vehicle.pos_m, old.s) : vehicle.pos_m, limit[sub]);
      limit[sub] = s - LENGTH[model] - GAP;
      result.set(vehicle.id, { vehicle, model, sub, s });
    }
  }
  return result;
}
```

**`frontend/src/utils/motion.ts`** (create or replace the whole file with this)

```ts
import {
  JUNCTION_HALF,
  angleOf,
  laneCentre,
  lateralOffset,
  leftOf,
  offsetPoint,
  pointOnLane,
  type LaneGeometry,
  type Point,
} from "./coordinates";
import type { Placed } from "./layout";

export interface Pose {
  x: number;
  z: number;
  angle: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);

/** Point and direction on the curve from `a` (heading `ha`) to `b` (heading `hb`). */
function curvePose(a: Point, ha: Point, b: Point, hb: Point, t: number): Pose {
  const straight = ha.x * hb.x + ha.z * hb.z !== 0;
  const c = straight
    ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
    : ha.x !== 0
      ? { x: b.x, z: a.z }
      : { x: a.x, z: b.z };
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    z: u * u * a.z + 2 * u * t * c.z + t * t * b.z,
    angle: angleOf(u * (c.x - a.x) + t * (b.x - c.x), u * (c.z - a.z) + t * (b.z - c.z)),
  };
}

function lanePose(lane: LaneGeometry, s: number, lateral: number): Pose {
  return { ...pointOnLane(lane, s, lateral), angle: angleOf(lane.heading.x, lane.heading.z) };
}

/** Front bumper pose, `alpha` (0..1) of the way from the previous tick to the current one. */
export function vehiclePose(
  previous: Placed | undefined,
  current: Placed,
  alpha: number,
  lanes: Map<string, LaneGeometry>,
): Pose {
  const lane = lanes.get(current.vehicle.lane)!;
  const lateral = lateralOffset(lane.kind, current.sub);
  if (!previous) return lanePose(lane, current.s, lateral);
  if (previous.vehicle.lane === current.vehicle.lane) {
    return lanePose(lane, lerp(previous.s, current.s, alpha), lateral);
  }
  if (previous.vehicle.next !== current.vehicle.lane) return lanePose(lane, current.s, lateral);

  const old = lanes.get(previous.vehicle.lane)!;
  const oldLateral = lateralOffset(old.kind, previous.sub);
  const from = pointOnLane(old, old.length, oldLateral);
  const to = pointOnLane(lane, 0, lateral);
  const toStopLine = old.length - previous.s;
  const crossing = distance(from, to);
  const travelled = alpha * (toStopLine + crossing + current.s);
  if (travelled < toStopLine) return lanePose(old, previous.s + travelled, oldLateral);
  if (travelled < toStopLine + crossing) {
    return curvePose(from, old.heading, to, lane.heading, (travelled - toStopLine) / crossing);
  }
  return lanePose(lane, travelled - toStopLine - crossing, lateral);
}

/**
 * Cosmetic drive-off for a vehicle that has just left the grid. The backend sends no
 * positions on exit roads, so the direction is worked out from the lane and junction.
 */
export function departurePose(last: Placed, travelled: number, lanes: Map<string, LaneGeometry>): Pose {
  const lane = lanes.get(last.vehicle.lane)!;
  const h = lane.heading;
  const straightLeavesGrid = lane.row + h.z < 0 || lane.row + h.z > 2 || lane.col + h.x < 0 || lane.col + h.x > 2;
  const left = leftOf(h);
  const exit = lane.kind === "R" ? { x: -left.x, z: -left.z } : straightLeavesGrid ? h : left;

  const lateral = lateralOffset(lane.kind, last.sub);
  const from = pointOnLane(lane, lane.length, lateral);
  const to = offsetPoint(lane.centre, exit, JUNCTION_HALF, laneCentre(1));
  const approach = lane.length - last.s;
  const crossing = distance(from, to);
  if (travelled < approach) return lanePose(lane, last.s + travelled, lateral);
  if (travelled < approach + crossing) return curvePose(from, h, to, exit, (travelled - approach) / crossing);
  const beyond = travelled - approach - crossing;
  return { x: to.x + exit.x * beyond, z: to.z + exit.z * beyond, angle: angleOf(exit.x, exit.z) };
}
```

**`frontend/src/utils/textures.ts`** (create or replace the whole file with this)

```ts
import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";

/** Small repeatable pseudo-random generator, so the city looks the same on every load. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Every texture is painted here on a canvas: nothing is downloaded. */
export function paint(width: number, height: number, draw: (c: CanvasRenderingContext2D) => void): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d")!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function asphaltTexture(): CanvasTexture {
  const random = seeded(7);
  const texture = paint(256, 256, (c) => {
    c.fillStyle = "#8d8a96";
    c.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 5000; i++) {
      const tone = 105 + Math.floor(random() * 80);
      c.fillStyle = `rgb(${tone},${tone - 3},${tone + 8})`;
      c.fillRect(random() * 256, random() * 256, 2, 2);
    }
  });
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
}

/** Soft round blob used for light pools, signal halos and vehicle shadows. */
export function glowTexture(): CanvasTexture {
  return paint(128, 128, (c) => {
    const gradient = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.45, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = gradient;
    c.fillRect(0, 0, 128, 128);
  });
}

export function windowTexture(seed: number): CanvasTexture {
  const random = seeded(seed);
  return paint(128, 256, (c) => {
    c.fillStyle = "#000000";
    c.fillRect(0, 0, 128, 256);
    for (let y = 10; y < 220; y += 22) {
      for (let x = 8; x < 120; x += 20) {
        const lit = random();
        c.fillStyle = lit > 0.55 ? (lit > 0.9 ? "#9fd4ff" : "#ffc979") : "#141026";
        c.fillRect(x, y, 13, 14);
      }
    }
    // shop front
    c.fillStyle = "#ff9d5c";
    c.fillRect(6, 232, 116, 20);
  });
}

export function textTexture(text: string, background: string, color: string, width = 512, height = 128): CanvasTexture {
  return paint(width, height, (c) => {
    c.fillStyle = background;
    c.fillRect(0, 0, width, height);
    c.strokeStyle = color;
    c.lineWidth = 6;
    c.strokeRect(8, 8, width - 16, height - 16);
    c.fillStyle = color;
    let size = Math.floor(height * 0.5);
    do {
      c.font = `bold ${size--}px system-ui, sans-serif`;
    } while (c.measureText(text).width > width - 40);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(text, width / 2, height / 2 + 2);
  });
}
```

**`frontend/src/utils/coordinates.test.ts`** (create or replace the whole file with this)

```ts
import { describe, expect, it } from "vitest";
import type { LaneKind, NetworkLane, Side } from "../types/simulation";
import { junctionCentre, laneGeometry, lateralOffset, pointOnLane } from "./coordinates";

const geometry = (side: Side, kind: LaneKind = "TL") => {
  const lane: NetworkLane = {
    id: `X_J5_${side}${kind}`, from: "X", to: "J5", side, kind, length_m: 210, capacity: 30,
  };
  return laneGeometry(lane, 1, 1);
};
const stop = (side: Side, kind: LaneKind = "TL") => pointOnLane(geometry(side, kind), 210, lateralOffset(kind, 0));

describe("lane geometry", () => {
  it("puts J5 at the origin and J1 to the north-west", () => {
    expect(junctionCentre(1, 1)).toEqual({ x: 0, z: 0 });
    expect(junctionCentre(0, 0)).toEqual({ x: -250, z: -250 });
  });

  it("keeps traffic on the left of the road", () => {
    expect(stop("W").z).toBeLessThan(0); // eastbound: north half
    expect(stop("E").z).toBeGreaterThan(0); // westbound: south half
    expect(stop("S").x).toBeLessThan(0); // northbound: west half
    expect(stop("N").x).toBeGreaterThan(0); // southbound: east half
  });

  it("uses three painted lanes with the right-turn lane next to the median", () => {
    const offsets = [lateralOffset("R", 0), lateralOffset("TL", 0), lateralOffset("TL", 1)];
    expect(offsets).toEqual([3.25, 7.75, 12.25]);
  });

  it("ends each lane at the stop line", () => {
    expect(stop("W").x).toBe(-20);
  });
});
```

**`frontend/src/utils/layout.test.ts`** (create or replace the whole file with this)

```ts
import { describe, expect, it } from "vitest";
import type { Network, VehicleState } from "../types/simulation";
import { buildGeometry } from "./coordinates";
import { GAP, LENGTH, layout, type Placed } from "./layout";

const network: Network = {
  junctions: [{ id: "J5", row: 1, col: 1 }],
  lanes: [{ id: "J4_J5_TL", from: "J4", to: "J5", side: "W", kind: "TL", length_m: 210, capacity: 30 }],
};
const lanes = buildGeometry(network);
const car = (id: number, pos_m: number): VehicleState => ({
  id, type: "car", lane: "J4_J5_TL", next: null, pos_m, state: "queued",
});

function overlaps(placed: Map<number, Placed>): boolean {
  const list = [...placed.values()];
  return list.some((a) =>
    list.some((b) => a !== b && a.sub === b.sub && a.s >= b.s && a.s - LENGTH[a.model] - GAP < b.s - 1e-9),
  );
}

describe("vehicle layout", () => {
  const queue = Array.from({ length: 20 }, (_, i) => car(i + 1, 210 - i * 7));

  it("spreads a queue over two lanes without overlap", () => {
    const placed = layout(queue, new Map(), lanes);
    expect(new Set([...placed.values()].map((p) => p.sub))).toEqual(new Set([0, 1]));
    expect(overlaps(placed)).toBe(false);
  });

  it("separates vehicles the simulation puts on the same spot", () => {
    const stacked = [1, 2, 3, 4, 5].map((id) => car(id, 50));
    expect(overlaps(layout(stacked, new Map(), lanes))).toBe(false);
  });

  it("never moves a vehicle backwards or changes its painted lane", () => {
    const first = layout([car(1, 100)], new Map(), lanes);
    const second = layout([car(2, 210), car(1, 90)], first, lanes);
    expect(second.get(1)!.s).toBe(100);
    expect(second.get(1)!.sub).toBe(first.get(1)!.sub);
  });
});
```

**`frontend/src/utils/motion.test.ts`** (create or replace the whole file with this)

```ts
import { describe, expect, it } from "vitest";
import type { Network, VehicleState } from "../types/simulation";
import { buildGeometry } from "./coordinates";
import type { Placed } from "./layout";
import { departurePose, vehiclePose } from "./motion";

const network: Network = {
  junctions: [{ id: "J4", row: 1, col: 0 }, { id: "J5", row: 1, col: 1 }],
  lanes: [
    { id: "W2_J4_TL", from: "W2", to: "J4", side: "W", kind: "TL", length_m: 140, capacity: 20 },
    { id: "J4_J5_TL", from: "J4", to: "J5", side: "W", kind: "TL", length_m: 210, capacity: 30 },
    { id: "J5_J4_TL", from: "J5", to: "J4", side: "E", kind: "TL", length_m: 210, capacity: 30 },
  ],
};
const lanes = buildGeometry(network);
const placed = (lane: string, s: number, next: string | null = null): Placed => {
  const vehicle: VehicleState = { id: 1, type: "car", lane, next, pos_m: s, state: "moving" };
  return { vehicle, model: "sedan", sub: 0, s };
};

describe("vehicle motion", () => {
  it("moves along a lane", () => {
    const a = vehiclePose(placed("J4_J5_TL", 10), placed("J4_J5_TL", 20), 0, lanes);
    const b = vehiclePose(placed("J4_J5_TL", 10), placed("J4_J5_TL", 20), 0.5, lanes);
    expect(b.x - a.x).toBeCloseTo(5);
  });

  it("crosses a junction without jumping", () => {
    const before = placed("W2_J4_TL", 140, "J4_J5_TL");
    const after = placed("J4_J5_TL", 0);
    const xs = [0, 0.25, 0.5, 0.75, 1].map((t) => vehiclePose(before, after, t, lanes).x);
    expect(xs[0]).toBeCloseTo(-270); // stop line of J4
    expect(xs[4]).toBeCloseTo(-230); // start of the link to J5
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it("drives straight out when the road ahead leaves the grid", () => {
    const pose = departurePose(placed("J5_J4_TL", 210), 100, lanes);
    expect(pose.x).toBeLessThan(-300);
    expect(Math.abs(pose.angle)).toBeCloseTo(Math.PI); // facing west
  });
});
```

Run `npm install`, then `npm test`. Expected: `Test Files 3 passed`, `Tests 10 passed`.
(Do not type-check yet; older scene files may not match until step 4.)

```powershell
git add frontend
git commit -m "feat: add three-lane geometry and vehicle layout"
git push
```

### Step 2: data connection

**`frontend/src/api.ts`** (create or replace the whole file with this)

```ts
import type { Network, WorldName } from "./types/simulation";

export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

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

**`frontend/src/store/simStore.ts`** (create or replace the whole file with this)

```ts
import { useSyncExternalStore } from "react";
import type { Snapshot } from "../types/simulation";

export interface Frames {
  previous: Snapshot | null;
  current: Snapshot | null;
  receivedAt: number;
  intervalMs: number;
}

/** The 3D scene reads this every frame without re-rendering React. */
export const frames: Frames = { previous: null, current: null, receivedAt: 0, intervalMs: 1000 };

let latest: Snapshot | null = null;
const listeners = new Set<() => void>();

export function pushSnapshot(snapshot: Snapshot, now: number): void {
  const current = frames.current;
  const sameStream =
    current !== null && current.run_id === snapshot.run_id && current.world === snapshot.world;

  if (!sameStream || snapshot.tick < current.tick) {
    frames.previous = null;
    frames.receivedAt = now;
  } else if (snapshot.tick > current.tick) {
    frames.previous = current;
    const gap = (now - frames.receivedAt) / (snapshot.tick - current.tick);
    // Ignore long gaps (pause, hidden tab); smooth the rest.
    if (gap < 3000) frames.intervalMs = 0.8 * frames.intervalMs + 0.2 * gap;
    frames.receivedAt = now;
  }
  frames.current = snapshot;
  latest = snapshot;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Latest snapshot, for React components that change once per tick. */
export function useSnapshot(): Snapshot | null {
  return useSyncExternalStore(subscribe, () => latest);
}
```

**`frontend/src/hooks/useTrafficSocket.ts`** (create or replace the whole file with this)

```ts
import { useEffect, useState } from "react";
import { socketUrl } from "../api";
import { pushSnapshot } from "../store/simStore";
import type { WorldName } from "../types/simulation";

export function useTrafficSocket(world: WorldName): boolean {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: number | undefined;
    let delayMs = 500;
    let closed = false;

    const connect = () => {
      socket = new WebSocket(socketUrl(world));
      socket.onopen = () => {
        delayMs = 500;
        setConnected(true);
      };
      socket.onmessage = (event) => pushSnapshot(JSON.parse(event.data), performance.now());
      socket.onclose = () => {
        if (closed) return;
        setConnected(false);
        timer = window.setTimeout(connect, delayMs);
        delayMs = Math.min(delayMs * 2, 8000);
      };
    };
    connect();

    return () => {
      closed = true;
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [world]);

  return connected;
}
```

Run `npm test`. Expected: 10 passed.

```powershell
git add frontend
git commit -m "feat: send commands to the simulation api"
git push
```

### Step 3: the 3D city

**`frontend/src/components/scene/Instances.tsx`** (create or replace the whole file with this)

```tsx
import { useLayoutEffect, useRef } from "react";
import { BoxGeometry, Color, InstancedMesh, Object3D, PlaneGeometry, type BufferGeometry, type Material } from "three";

export interface Item {
  x: number;
  y: number;
  z: number;
  /** rotation about y */
  r?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  color?: string;
}

export const UNIT_BOX = new BoxGeometry(1, 1, 1);
/** A 1 x 1 plane lying flat on the ground. */
export const UNIT_FLAT = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** Many copies of one shape in a single draw call, placed once. */
export default function Instances({ items, geometry, material }: { items: Item[]; geometry: BufferGeometry; material: Material }) {
  const mesh = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const object = new Object3D();
    const color = new Color();
    items.forEach((item, i) => {
      object.position.set(item.x, item.y, item.z);
      object.rotation.set(0, item.r ?? 0, 0);
      object.scale.set(item.sx ?? 1, item.sy ?? 1, item.sz ?? 1);
      object.updateMatrix();
      mesh.current!.setMatrixAt(i, object.matrix);
      if (item.color) mesh.current!.setColorAt(i, color.set(item.color));
    });
    mesh.current!.instanceMatrix.needsUpdate = true;
    if (mesh.current!.instanceColor) mesh.current!.instanceColor.needsUpdate = true;
  }, [items]);

  return <instancedMesh ref={mesh} args={[geometry, material, items.length]} frustumCulled={false} />;
}
```

**`frontend/src/components/scene/Sky.tsx`** (create or replace the whole file with this)

```tsx
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BackSide, Color, Mesh, ShaderMaterial } from "three";

export const HORIZON = "#4a3566";

/** Dusk gradient dome that follows the camera, matching the fog at the horizon. */
export default function Sky() {
  const dome = useRef<Mesh>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { low: { value: new Color(HORIZON) }, high: { value: new Color("#141631") } },
        vertexShader: `
          varying float height;
          void main() {
            height = normalize(position).y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 low;
          uniform vec3 high;
          varying float height;
          void main() {
            gl_FragColor = vec4(mix(low, high, smoothstep(0.0, 0.45, height)), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );

  useFrame(({ camera }) => dome.current!.position.copy(camera.position));

  return (
    <mesh ref={dome} material={material} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1500, 24, 12]} />
    </mesh>
  );
}
```

**`frontend/src/components/scene/Roads.tsx`** (create or replace the whole file with this)

```tsx
import { useMemo } from "react";
import { MeshLambertMaterial, MeshStandardMaterial } from "three";
import {
  EXTENT,
  JUNCTION_HALF,
  MEDIAN_HALF,
  ROAD_HALF,
  ROAD_LINES,
  SPACING,
  HEADING,
  LANE_WIDTH,
  angleOf,
  junctionCentre,
  laneCentre,
  offsetPoint,
} from "../../utils/coordinates";
import { asphaltTexture } from "../../utils/textures";
import Instances, { UNIT_BOX, UNIT_FLAT, type Item } from "./Instances";

export const SIDEWALK = 6;

/** Stretches of a road between junction boxes. */
export function segments(): [number, number][] {
  const cuts = [-EXTENT, ...ROAD_LINES.flatMap((c) => [c - JUNCTION_HALF, c + JUNCTION_HALF]), EXTENT];
  return Array.from({ length: cuts.length / 2 }, (_, i) => [cuts[2 * i], cuts[2 * i + 1]]);
}

function build() {
  const asphalt: Item[] = [];
  const white: Item[] = [];
  const yellow: Item[] = [];
  const concrete: Item[] = [];
  const curbs: Item[] = [];
  const paving: Item[] = [];

  // `along` runs down a road, `across` is measured from its centre line.
  const place = (list: Item[], eastWest: boolean, line: number, along: number, across: number, y: number, length: number, width: number, height = 1, color?: string) =>
    list.push({
      x: eastWest ? along : line + across,
      z: eastWest ? line + across : along,
      y,
      sx: eastWest ? length : width,
      sz: eastWest ? width : length,
      sy: height,
      color,
    });

  for (const line of ROAD_LINES) {
    for (const eastWest of [true, false]) {
      // North-south roads sit a hair higher so the crossing areas do not flicker.
      place(asphalt, eastWest, line, 0, 0, eastWest ? 0 : 0.02, EXTENT * 2, ROAD_HALF * 2);
      for (const [from, to] of segments()) {
        const mid = (from + to) / 2;
        const length = to - from;
        place(concrete, eastWest, line, mid, 0, 0.25, length - 9, MEDIAN_HALF * 2 - 0.3, 0.5);
        for (const side of [-1, 1]) {
          for (const offset of [MEDIAN_HALF + 0.3, MEDIAN_HALF + 0.75]) {
            place(yellow, eastWest, line, mid, side * offset, 0.06, length - 8, 0.22);
          }
          for (const lane of [1, 2]) {
            for (let along = from + 8; along < to - 8; along += 9) {
              place(white, eastWest, line, along, side * (MEDIAN_HALF + LANE_WIDTH * lane), 0.06, 3.5, 0.28);
            }
          }
          place(paving, eastWest, line, mid, side * (ROAD_HALF + SIDEWALK / 2), 0.2, length - 2 * (ROAD_HALF - JUNCTION_HALF + SIDEWALK), SIDEWALK, 0.4);
          // black-and-yellow kerbs on the pavement edge and both sides of the median
          let n = 0;
          for (let along = from + 1; along < to; along += 2, n++) {
            const color = n % 2 ? "#f4c430" : "#17151d";
            place(curbs, eastWest, line, along, side * (ROAD_HALF + 0.25), 0.3, 2, 0.5, 0.6, color);
            if (along > from + 4 && along < to - 4) {
              place(curbs, eastWest, line, along, side * (MEDIAN_HALF - 0.15), 0.32, 2, 0.35, 0.64, color);
            }
          }
        }
      }
    }
  }

  // Stop lines and zebra crossings at every approach.
  for (const row of [0, 1, 2]) {
    for (const col of [0, 1, 2]) {
      const centre = junctionCentre(row, col);
      for (const heading of Object.values(HEADING)) {
        const r = angleOf(heading.x, heading.z);
        const stop = offsetPoint(centre, heading, -JUNCTION_HALF + 0.4, (MEDIAN_HALF + ROAD_HALF) / 2);
        white.push({ ...stop, y: 0.07, r, sx: 0.7, sz: ROAD_HALF - MEDIAN_HALF });
        for (let lateral = 1.2; lateral < ROAD_HALF; lateral += 1.8) {
          for (const sign of [1, -1]) {
            const stripe = offsetPoint(centre, heading, -(ROAD_HALF + 2.6), sign * lateral);
            white.push({ ...stripe, y: 0.07, r, sx: 3.4, sz: 0.9 });
          }
        }
      }
    }
  }
  // Arrow in the right-turn lane of each approach.
  for (const row of [0, 1, 2]) {
    for (const col of [0, 1, 2]) {
      for (const heading of Object.values(HEADING)) {
        const c = junctionCentre(row, col);
        const r = angleOf(heading.x, heading.z);
        white.push({ ...offsetPoint(c, heading, -JUNCTION_HALF - 9, laneCentre(0)), y: 0.07, r, sx: 4, sz: 0.35 });
        white.push({ ...offsetPoint(c, heading, -JUNCTION_HALF - 7, laneCentre(0) - 0.8), y: 0.07, r, sx: 0.35, sz: 1.8 });
      }
    }
  }
  return { asphalt, white, yellow, concrete, curbs, paving };
}

export default function Roads() {
  const items = useMemo(build, []);
  const materials = useMemo(() => {
    const texture = asphaltTexture();
    texture.repeat.set(6, 6);
    // Each road strip is one stretched plane, so tile the grain in world space.
    const asphalt = new MeshStandardMaterial({ color: "#5d586c", map: texture, roughness: 0.62, metalness: 0.2 });
    asphalt.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
         vec4 road = modelMatrix * instanceMatrix * vec4(position, 1.0);
         vMapUv = road.xz / 14.0;`,
      );
    };
    return {
      asphalt,
      white: new MeshLambertMaterial({ color: "#e9e6f2", emissive: "#3a3747" }),
      yellow: new MeshLambertMaterial({ color: "#ffcc33", emissive: "#3d2c00" }),
      concrete: new MeshLambertMaterial({ color: "#8c8698" }),
      curbs: new MeshLambertMaterial({ color: "#ffffff" }),
      paving: new MeshLambertMaterial({ color: "#6e5d72" }),
      ground: new MeshLambertMaterial({ color: "#241d38" }),
    };
  }, []);

  return (
    <group>
      <mesh position={[0, -0.3, 0]} rotation={[-Math.PI / 2, 0, 0]} material={materials.ground}>
        <planeGeometry args={[SPACING * 12, SPACING * 12]} />
      </mesh>
      <Instances items={items.asphalt} geometry={UNIT_FLAT} material={materials.asphalt} />
      <Instances items={items.white} geometry={UNIT_FLAT} material={materials.white} />
      <Instances items={items.yellow} geometry={UNIT_FLAT} material={materials.yellow} />
      <Instances items={items.concrete} geometry={UNIT_BOX} material={materials.concrete} />
      <Instances items={items.curbs} geometry={UNIT_BOX} material={materials.curbs} />
      <Instances items={items.paving} geometry={UNIT_BOX} material={materials.paving} />
    </group>
  );
}
```

**`frontend/src/components/scene/Cityscape.tsx`** (create or replace the whole file with this)

```tsx
import { useMemo } from "react";
import {
  AdditiveBlending,
  BoxGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  MeshBasicMaterial,
  MeshLambertMaterial,
} from "three";
import { EXTENT, ROAD_HALF, ROAD_LINES } from "../../utils/coordinates";
import { glowTexture, seeded, windowTexture } from "../../utils/textures";
import Instances, { UNIT_BOX, UNIT_FLAT, type Item } from "./Instances";
import { SIDEWALK, segments } from "./Roads";

const HEIGHTS = [16, 24, 34, 48];
const WIDTH = 18;
const WALLS = ["#7a5c8e", "#4f5b93", "#8a5a63", "#3f6f7d", "#6b628f", "#9a7256"];
const LEAVES = ["#2f8f5b", "#3fa75f", "#257a63", "#56b36a", "#2f8f5b", "#e2574c", "#ef7fae"];

function build() {
  const random = seeded(42);
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
  const buildings: Item[][] = HEIGHTS.map(() => []);
  const roofs: Item[] = [];
  const trunks: Item[] = [];
  const leaves: Item[] = [];
  const planters: Item[] = [];
  const poles: Item[] = [];
  const arms: Item[] = [];
  const lamps: Item[] = [];
  const pools: Item[] = [];
  const bulbs: Item[] = [];
  const taken: { x: number; z: number }[] = [];

  const nearRoad = (v: number, margin: number) => ROAD_LINES.some((c) => Math.abs(v - c) < margin);

  for (const line of ROAD_LINES) {
    for (const eastWest of [true, false]) {
      const at = (along: number, across: number) =>
        eastWest ? { x: along, z: line + across } : { x: line + across, z: along };
      for (const [from, to] of segments()) {
        for (const side of [-1, 1]) {
          for (let along = from + 17; along < to - 14; along += 11) {
            const spot = at(along, side * (ROAD_HALF + 3.6));
            const lampHere = Math.round((along - from - 17) / 11) % 3 === 1;
            if (lampHere) {
              poles.push({ ...spot, y: 6, sy: 12 });
              const head = at(along, side * (ROAD_HALF + 0.6));
              const arm = at(along, side * (ROAD_HALF + 2.1));
              arms.push({ ...arm, y: 11.8, sx: eastWest ? 0.3 : 3.4, sy: 0.3, sz: eastWest ? 3.4 : 0.3 });
              lamps.push({ ...head, y: 11.6, sx: 1.4, sy: 0.5, sz: 1.4 });
              pools.push({ ...at(along, side * (ROAD_HALF - 4)), y: 0.09, sx: 24, sz: 24 });
            } else {
              const height = 4 + random() * 2;
              trunks.push({ ...spot, y: height / 2, sy: height });
              const color = pick(LEAVES);
              leaves.push({ ...spot, y: height + 1.6, sx: 3.1, sy: 2.7, sz: 3.1, r: random() * 6, color });
              leaves.push({ x: spot.x + random() - 0.5, z: spot.z + random() - 0.5, y: height + 3.6, sx: 2.1, sy: 2, sz: 2.1, r: random() * 6, color });
              planters.push({ ...spot, y: 0.9, sx: 2.6, sy: 1, sz: 2.6 });
            }
          }
        }
      }
      // Buildings along both sides, including beyond the edge of the grid.
      for (const side of [-1, 1]) {
        for (let along = -EXTENT + 12; along < EXTENT; along += WIDTH + 3) {
          const across = side * (ROAD_HALF + SIDEWALK + WIDTH / 2 + 1);
          const spot = at(along, across);
          const cross = eastWest ? spot.x : spot.z;
          if (nearRoad(cross, ROAD_HALF + SIDEWALK + WIDTH / 2 + 1)) continue;
          if (taken.some((t) => Math.abs(t.x - spot.x) < WIDTH + 1 && Math.abs(t.z - spot.z) < WIDTH + 1)) continue;
          taken.push(spot);
          const variant = Math.floor(random() * HEIGHTS.length);
          const height = HEIGHTS[variant];
          const color = pick(WALLS);
          buildings[variant].push({ ...spot, y: height / 2, color });
          roofs.push({ ...spot, y: height + 0.6, sx: WIDTH * 0.6, sy: 1.2, sz: WIDTH * 0.6, color });
          // a string of festive lights over the shop front
          for (let b = -8; b <= 8; b += 2) {
            const bulb = at(along + b, side * (ROAD_HALF + SIDEWALK + 0.8));
            bulbs.push({ ...bulb, y: 4.2 - Math.cos(b / 3) * 0.4, sx: 0.35, sy: 0.35, sz: 0.35, color: pick(["#ffd166", "#ff6b8a", "#6ee7ff", "#8dff9a"]) });
          }
        }
      }
    }
  }
  return { buildings, roofs, trunks, leaves, planters, poles, arms, lamps, pools, bulbs };
}

export default function Cityscape() {
  const items = useMemo(build, []);
  const assets = useMemo(() => {
    const walls = HEIGHTS.map((height, i) => ({
      geometry: new BoxGeometry(WIDTH, height, WIDTH),
      material: new MeshLambertMaterial({ emissive: "#ffffff", emissiveMap: windowTexture(11 + i), emissiveIntensity: 0.85 }),
    }));
    return {
      walls,
      trunk: new CylinderGeometry(0.35, 0.5, 1, 6),
      leaf: new IcosahedronGeometry(1, 0),
      pole: new CylinderGeometry(0.22, 0.3, 1, 6),
      plain: new MeshLambertMaterial({ color: "#ffffff" }),
      bark: new MeshLambertMaterial({ color: "#5b4033" }),
      planter: new MeshLambertMaterial({ color: "#9b7f8f" }),
      steel: new MeshLambertMaterial({ color: "#8d93a8" }),
      lamp: new MeshBasicMaterial({ color: "#ffe2a8", toneMapped: false }),
      bulb: new MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
      pool: new MeshBasicMaterial({
        color: "#ffb45e", map: glowTexture(), transparent: true, opacity: 0.34, blending: AdditiveBlending, depthWrite: false,
      }),
    };
  }, []);

  return (
    <group>
      {items.buildings.map((list, i) => (
        <Instances key={i} items={list} geometry={assets.walls[i].geometry} material={assets.walls[i].material} />
      ))}
      <Instances items={items.roofs} geometry={UNIT_BOX} material={assets.plain} />
      <Instances items={items.trunks} geometry={assets.trunk} material={assets.bark} />
      <Instances items={items.leaves} geometry={assets.leaf} material={assets.plain} />
      <Instances items={items.planters} geometry={UNIT_BOX} material={assets.planter} />
      <Instances items={items.poles} geometry={assets.pole} material={assets.steel} />
      <Instances items={items.arms} geometry={UNIT_BOX} material={assets.steel} />
      <Instances items={items.lamps} geometry={UNIT_BOX} material={assets.lamp} />
      <Instances items={items.bulbs} geometry={assets.leaf} material={assets.bulb} />
      <Instances items={items.pools} geometry={UNIT_FLAT} material={assets.pool} />
    </group>
  );
}
```

**`frontend/src/components/scene/Gantries.tsx`** (create or replace the whole file with this)

```tsx
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import {
  AdditiveBlending,
  Color,
  InstancedMesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
} from "three";
import { useSnapshot } from "../../store/simStore";
import type { JunctionState, Side } from "../../types/simulation";
import {
  HEADING,
  JUNCTION_HALF,
  MEDIAN_HALF,
  ROAD_HALF,
  angleOf,
  junctionCentre,
  laneCentre,
  offsetPoint,
} from "../../utils/coordinates";
import { glowTexture, textTexture } from "../../utils/textures";
import Instances, { UNIT_BOX, UNIT_FLAT, type Item } from "./Instances";

const COLORS = { RED: "#ff2b2b", YELLOW: "#ffb300", GREEN: "#1fff7a", OFF: "#231f2b" };
const NAMES = ["NORTH WEST", "NORTH", "NORTH EAST", "WEST", "HSR CORRIDOR", "EAST", "SOUTH WEST", "SOUTH", "SOUTH EAST"];
const HEIGHT = 10;
const OPPOSITE: Record<Side, Side> = { N: "S", S: "N", E: "W", W: "E" };

interface Approach {
  junction: string;
  index: number;
  side: Side;
  axis: "EW" | "NS";
}

const APPROACHES: Approach[] = [0, 1, 2].flatMap((row) =>
  [0, 1, 2].flatMap((col) =>
    (["N", "E", "S", "W"] as Side[]).map((side) => ({
      junction: `J${row * 3 + col + 1}`,
      index: row * 3 + col,
      side,
      axis: side === "E" || side === "W" ? ("EW" as const) : ("NS" as const),
    })),
  ),
);

/** The gantry an approach obeys stands on the far side of the junction, facing its drivers. */
function frame(a: Approach) {
  const centre = junctionCentre(Math.floor(a.index / 3), a.index % 3);
  const heading = HEADING[a.side];
  const at = (lateral: number, along = JUNCTION_HALF + 3) => offsetPoint(centre, heading, along, lateral);
  return { at, heading, r: angleOf(heading.x, heading.z) };
}

/**
 * The gantry of the opposite approach stands right in front of the camera with its back to
 * it, so it is left out at the watched junction.
 */
const hides = (a: Approach, focus: number, side: Side) => a.index === focus && a.side === OPPOSITE[side];

function structure(focus: number, side: Side) {
  const steel: Item[] = [];
  const housings: Item[] = [];
  const boards: Item[][] = NAMES.map(() => []);
  for (const a of APPROACHES) {
    if (hides(a, focus, side)) continue;
    const { at, r } = frame(a);
    const middle = (MEDIAN_HALF + ROAD_HALF) / 2;
    for (const post of [0, ROAD_HALF + 1.2]) steel.push({ ...at(post), y: (HEIGHT + 3) / 2, sx: 0.7, sy: HEIGHT + 3, sz: 0.7 });
    for (const y of [HEIGHT + 1.4, HEIGHT + 3]) steel.push({ ...at(middle), y, r, sx: 0.45, sy: 0.45, sz: ROAD_HALF + 1.2 });
    for (let lateral = 2; lateral < ROAD_HALF; lateral += 2.6) {
      steel.push({ ...at(lateral), y: HEIGHT + 2.2, r, sx: 0.25, sy: 1.6, sz: 0.25 });
    }
    housings.push({ ...at(laneCentre(0)), y: HEIGHT, r, sx: 0.9, sy: 2, sz: 4.4 });
    housings.push({ ...at((laneCentre(1) + laneCentre(2)) / 2), y: HEIGHT, r, sx: 0.9, sy: 2.4, sz: 6.4 });
    // board faces the driver, against the direction of travel
    boards[a.index].push({ ...at(middle + 1, JUNCTION_HALF + 2.5), y: HEIGHT + 4.4, r: r - Math.PI / 2 });
  }
  return { steel, housings, boards };
}

export default function Gantries({ focus, side }: { focus: number; side: Side }) {
  const snapshot = useSnapshot();
  const lenses = useRef<InstancedMesh>(null);
  const halos = useRef<InstancedMesh>(null);
  const pools = useRef<InstancedMesh>(null);
  const lights = useRef<(PointLight | null)[]>([]);
  const items = useMemo(() => structure(focus, side), [focus, side]);
  const assets = useMemo(() => {
    const glow = glowTexture();
    const additive = { map: glow, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false };
    return {
      lens: new SphereGeometry(0.95, 12, 10),
      halo: new PlaneGeometry(5.4, 5.4),
      board: new PlaneGeometry(12, 3),
      steel: new MeshLambertMaterial({ color: "#a9afc4", emissive: "#20222e" }),
      housing: new MeshLambertMaterial({ color: "#15131c" }),
      lit: new MeshBasicMaterial({ toneMapped: false }),
      halos: new MeshBasicMaterial({ ...additive, opacity: 0.7 }),
      pools: new MeshBasicMaterial({ ...additive, opacity: 0.3 }),
      boards: NAMES.map(
        (name, i) => new MeshBasicMaterial({ map: textTexture(`J${i + 1} — ${name}`, "#0e6b4a", "#eafff4") }),
      ),
    };
  }, []);

  // lens order per approach: right-turn (red, amber, green-arrow), then through (red, amber, green)
  useLayoutEffect(() => {
    const object = new Object3D();
    APPROACHES.forEach((a, i) => {
      const { at, r, heading } = frame(a);
      const heads = [
        { middle: laneCentre(0), step: 1.35, scale: 0.75 },
        { middle: (laneCentre(1) + laneCentre(2)) / 2, step: 2, scale: 1 },
      ];
      heads.forEach((head, h) => {
        [1, 0, -1].forEach((slot, lamp) => {
          const index = i * 6 + h * 3 + lamp;
          // red sits on the driver's right, nearest the median
          const lateral = head.middle - slot * head.step;
          const p = at(lateral, JUNCTION_HALF + 2.5);
          object.position.set(p.x, HEIGHT, p.z);
          object.rotation.set(0, 0, 0);
          const scale = hides(a, focus, side) ? 0 : head.scale;
          object.scale.setScalar(scale);
          object.updateMatrix();
          lenses.current!.setMatrixAt(index, object.matrix);
          object.position.set(p.x - heading.x * 0.9, HEIGHT, p.z - heading.z * 0.9);
          object.rotation.set(0, r - Math.PI / 2, 0);
          object.updateMatrix();
          halos.current!.setMatrixAt(index, object.matrix);
        });
        const stop = offsetPoint(
          junctionCentre(Math.floor(a.index / 3), a.index % 3), heading, -JUNCTION_HALF, head.middle,
        );
        object.position.set(stop.x, 0.12, stop.z);
        object.rotation.set(0, r, 0);
        object.scale.set(14, 1, h === 0 ? 5 : 9);
        object.updateMatrix();
        pools.current!.setMatrixAt(i * 2 + h, object.matrix);
      });
    });
    [lenses, halos, pools].forEach((mesh) => (mesh.current!.instanceMatrix.needsUpdate = true));
  }, [focus, side]);

  useLayoutEffect(() => {
    const states = new Map<string, JunctionState>(snapshot?.junctions.map((j) => [j.id, j]));
    const color = new Color();
    APPROACHES.forEach((a, i) => {
      const state = states.get(a.junction);
      (["R", "TL"] as const).forEach((kind, h) => {
        const signal = state?.phase === `${a.axis}_${kind}` ? state.signal : "ALL_RED";
        const active = signal === "GREEN" ? 2 : signal === "YELLOW" ? 1 : 0;
        const value = [COLORS.RED, COLORS.YELLOW, COLORS.GREEN][active];
        for (let lamp = 0; lamp < 3; lamp++) {
          const index = i * 6 + h * 3 + lamp;
          lenses.current!.setColorAt(index, color.set(lamp === active ? value : COLORS.OFF));
          // additive blending: black is invisible
          halos.current!.setColorAt(index, color.set(lamp === active ? value : "#000000"));
        }
        pools.current!.setColorAt(i * 2 + h, color.set(value));
      });
    });
    [lenses, halos, pools].forEach((mesh) => {
      if (mesh.current!.instanceColor) mesh.current!.instanceColor.needsUpdate = true;
    });
  }, [snapshot]);

  // Real coloured light only at the watched junction: four lights, whatever the grid size.
  useFrame(() => {
    const state = snapshot?.junctions.find((j) => j.id === `J${focus + 1}`);
    APPROACHES.filter((a) => a.index === focus).forEach((a, i) => {
      const light = lights.current[i];
      if (!light) return;
      const p = frame(a).at(laneCentre(1), JUNCTION_HALF);
      light.position.set(p.x, HEIGHT - 2, p.z);
      const lit = state && state.phase.startsWith(a.axis) && state.signal !== "ALL_RED";
      light.color.set(lit ? (state.signal === "GREEN" ? COLORS.GREEN : COLORS.YELLOW) : COLORS.RED);
    });
  });

  const count = APPROACHES.length;
  return (
    <group>
      <Instances key={`steel-${items.steel.length}`} items={items.steel} geometry={UNIT_BOX} material={assets.steel} />
      <Instances items={items.housings} geometry={UNIT_BOX} material={assets.housing} />
      {items.boards.map((list, i) => (
        <Instances key={`${i}-${list.length}`} items={list} geometry={assets.board} material={assets.boards[i]} />
      ))}
      <instancedMesh ref={lenses} args={[assets.lens, assets.lit, count * 6]} frustumCulled={false} />
      <instancedMesh ref={halos} args={[assets.halo, assets.halos, count * 6]} frustumCulled={false} />
      <instancedMesh ref={pools} args={[UNIT_FLAT, assets.pools, count * 2]} frustumCulled={false} />
      {[0, 1, 2, 3].map((i) => (
        <pointLight key={i} ref={(light) => void (lights.current[i] = light)} intensity={160} distance={34} decay={1.6} />
      ))}
    </group>
  );
}
```

**`frontend/src/components/scene/vehicleModels.ts`** (create or replace the whole file with this)

```ts
import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  type Material,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Model } from "../../utils/layout";
import { LENGTH } from "../../utils/layout";
import { glowTexture, textTexture } from "../../utils/textures";

/** How a part takes its colour: the vehicle's paint, brake lights, or a fixed material. */
export type Tint = "paint" | "brake" | "none";

export interface Part {
  geometry: BufferGeometry;
  material: Material;
  tint: Tint;
}

export const PAINT: Record<Model, string[]> = {
  sedan: ["#f4f4f8", "#e4483c", "#3d7bff", "#c9ccd6", "#8b5cf6", "#14b8a6"],
  hatch: ["#ff8a3d", "#f4f4f8", "#e0457b", "#4cc2ff", "#ffd23f", "#59606e"],
  auto: ["#1f9d55"],
  bus: ["#2563eb", "#ea6a1f"],
  ambulance: ["#ffffff"],
};

// All models face +x, sit on y = 0 and are centred on the origin.
const box = (l: number, h: number, w: number, x: number, y: number, z = 0) =>
  new BoxGeometry(l, h, w).translate(x, y, z).toNonIndexed();
const round = (l: number, h: number, w: number, x: number, y: number, radius = 0.3) =>
  new RoundedBoxGeometry(l, h, w, 2, radius).translate(x, y, 0);
const wheel = (x: number, z: number, radius: number) =>
  new CylinderGeometry(radius, radius, 0.55, 12).rotateX(Math.PI / 2).translate(x, radius, z).toNonIndexed();
const merge = (...parts: BufferGeometry[]) => mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
const wheels = (x: number, z: number, radius: number) =>
  merge(wheel(x, z, radius), wheel(x, -z, radius), wheel(-x, z, radius), wheel(-x, -z, radius));
const pair = (x: number, y: number, z: number, l: number, h: number, w: number) =>
  merge(box(l, h, w, x, y, z), box(l, h, w, x, y, -z));
const flat = (l: number, w: number, x: number, y: number) =>
  new PlaneGeometry(l, w).rotateX(-Math.PI / 2).translate(x, y, 0);

export function buildModels(): Record<Model, Part[]> {
  const glow = glowTexture();
  const paint = new MeshStandardMaterial({ roughness: 0.35, metalness: 0.25 });
  const glass = new MeshStandardMaterial({ color: "#14203a", roughness: 0.15, metalness: 0.6 });
  const rubber = new MeshLambertMaterial({ color: "#121117" });
  const head = new MeshBasicMaterial({ color: "#fff7d6", toneMapped: false });
  const brake = new MeshBasicMaterial({ toneMapped: false });
  const warm = new MeshBasicMaterial({ color: "#ffd99a", toneMapped: false });
  const beam = new MeshBasicMaterial({
    color: "#fff0c4", map: glow, transparent: true, opacity: 0.22, blending: AdditiveBlending, depthWrite: false,
  });
  const shadow = new MeshBasicMaterial({ color: "#000000", map: glow, transparent: true, opacity: 0.6, depthWrite: false });

  const fixed = (geometry: BufferGeometry, material: Material): Part => ({ geometry, material, tint: "none" });
  /** Head lamps, tail lamps, their light on the road and a soft shadow. */
  const lights = (model: Model, width: number, y: number): Part[] => {
    const half = LENGTH[model] / 2;
    return [
      fixed(pair(half - 0.02, y, width * 0.34, 0.12, 0.34, 0.6), head),
      { geometry: pair(-half + 0.02, y, width * 0.34, 0.12, 0.36, 0.7), material: brake, tint: "brake" },
      fixed(flat(9, width + 2, half + 3.5, 0.14), beam),
      fixed(flat(LENGTH[model] + 2, width + 1.6, 0, 0.1), shadow),
    ];
  };

  const car = (model: "sedan" | "hatch", cabin: number, shift: number): Part[] => {
    const length = LENGTH[model];
    return [
      { geometry: merge(round(length, 1.25, 3.1, 0, 1.25, 0.45), round(cabin - 0.6, 0.28, 2.55, shift - 0.1, 3.02, 0.12)), material: paint, tint: "paint" },
      fixed(round(cabin, 1.25, 2.75, shift, 2.3, 0.55), glass),
      fixed(wheels(length * 0.31, 1.45, 0.68), rubber),
      ...lights(model, 3.1, 1.35),
    ];
  };

  const busBoard = new MeshBasicMaterial({ map: textTexture("335E · HSR LAYOUT", "#111018", "#ffb347") });
  return {
    sedan: car("sedan", 3.1, -0.35),
    hatch: car("hatch", 3.4, -0.75),
    auto: [
      { geometry: merge(round(4.4, 1.2, 2.7, 0, 1.2, 0.35), round(0.9, 1.3, 2.5, -1.6, 2.3, 0.2)), material: paint, tint: "paint" },
      fixed(round(3.1, 0.5, 2.8, -0.3, 3.35, 0.2), new MeshStandardMaterial({ color: "#ffd21f", roughness: 0.5 })),
      fixed(merge(box(0.1, 1.2, 2.3, 1.25, 2.4), box(0.15, 1.4, 0.15, 1.2, 2.5, 1.25), box(0.15, 1.4, 0.15, 1.2, 2.5, -1.25)), glass),
      fixed(merge(wheel(1.55, 0, 0.55), wheel(-1.3, 1.25, 0.55), wheel(-1.3, -1.25, 0.55)), rubber),
      ...lights("auto", 2.7, 1.3),
    ],
    bus: [
      { geometry: merge(round(11.5, 1.9, 3.5, 0, 1.8, 0.35), round(11.5, 0.8, 3.5, 0, 4.3, 0.35)), material: paint, tint: "paint" },
      fixed(box(11.2, 1.3, 3.4, 0, 3.3), glass),
      fixed(merge(...[-4.4, -2.6, -0.8, 1, 2.8, 4.6].map((x) => box(1.4, 0.8, 3.46, x, 3.35))), warm),
      fixed(box(0.14, 0.7, 2.8, 5.77, 4.35), busBoard),
      fixed(wheels(3.9, 1.65, 0.8), rubber),
      ...lights("bus", 3.5, 1.4),
    ],
    ambulance: [
      { geometry: merge(round(4.6, 2.8, 3.2, -1.1, 2.2), round(2.4, 1.9, 3.1, 2.2, 1.75, 0.5)), material: paint, tint: "paint" },
      fixed(box(1.2, 0.85, 3.14, 2.6, 2.35), glass),
      fixed(merge(box(4.62, 0.55, 3.24, -1.1, 1.9), box(1.3, 0.4, 3.26, -1.1, 2.9), box(0.4, 1.3, 3.26, -1.1, 2.9)), new MeshBasicMaterial({ color: "#e8212e" })),
      fixed(wheels(2.2, 1.5, 0.72), rubber),
      ...lights("ambulance", 3.2, 1.3),
    ],
  };
}
```

**`frontend/src/components/scene/Vehicles.tsx`** (create or replace the whole file with this)

```tsx
import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import { Color, Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D, PointLight } from "three";
import { frames } from "../../store/simStore";
import type { Snapshot } from "../../types/simulation";
import type { LaneGeometry } from "../../utils/coordinates";
import { LENGTH, layout, type Model, type Placed } from "../../utils/layout";
import { departurePose, vehiclePose, type Pose } from "../../utils/motion";
import { PAINT, buildModels } from "./vehicleModels";

const CAPACITY: Record<Model, number> = { sedan: 1200, hatch: 1200, auto: 600, bus: 250, ambulance: 8 };
const MODELS = Object.keys(CAPACITY) as Model[];
const AMBULANCES = [0, 1, 2, 3];

interface State {
  snapshot: Snapshot | null;
  previous: Map<number, Placed>;
  current: Map<number, Placed>;
  departing: { placed: Placed; since: number }[];
}

const empty = (): State => ({ snapshot: null, previous: new Map(), current: new Map(), departing: [] });

/** Recomputes drawn positions when a new tick arrives. */
function advance(state: State, snapshot: Snapshot, lanes: Map<string, LaneGeometry>, now: number): State {
  const old = state.snapshot;
  const same = old && old.run_id === snapshot.run_id && old.world === snapshot.world && snapshot.tick >= old.tick;
  if (!same) {
    return { snapshot, previous: new Map(), current: layout(snapshot.vehicles, new Map(), lanes), departing: [] };
  }
  if (snapshot.tick === old.tick) {
    return { ...state, snapshot, current: layout(snapshot.vehicles, state.previous, lanes) };
  }
  const current = layout(snapshot.vehicles, state.current, lanes);
  const departing = state.departing.filter((d) => now - d.since < 6000);
  for (const [id, placed] of state.current) {
    const lane = lanes.get(placed.vehicle.lane)!;
    if (!current.has(id) && placed.vehicle.next === null && placed.s > lane.length - 25) {
      departing.push({ placed, since: now });
    }
  }
  return { snapshot, previous: state.current, current, departing };
}

/** Each model part is one instanced mesh, so the draw calls do not grow with traffic. */
export default function Vehicles({ lanes }: { lanes: Map<string, LaneGeometry> }) {
  const models = useMemo(buildModels, []);
  const meshes = useRef<Record<string, InstancedMesh | null>>({});
  const beacons = useRef<(Group | null)[]>([]);
  const state = useRef<State>(empty());
  const tools = useMemo(() => ({ object: new Object3D(), color: new Color() }), []);

  useLayoutEffect(() => {
    for (const model of MODELS) {
      models[model].forEach((part, p) => {
        const mesh = meshes.current[`${model}${p}`]!;
        // colour buffers must exist before the first frame is compiled
        if (part.tint !== "none") {
          for (let i = 0; i < CAPACITY[model]; i++) mesh.setColorAt(i, tools.color.set("#ffffff"));
        }
        mesh.count = 0;
      });
    }
  }, [models, tools]);

  useFrame(({ clock }) => {
    const { current: snapshot, previous: earlier, receivedAt, intervalMs } = frames;
    if (!snapshot) return;
    const now = performance.now();
    if (state.current.snapshot !== snapshot) state.current = advance(state.current, snapshot, lanes, now);
    const { current, previous, departing } = state.current;
    const alpha = earlier ? Math.min(1, (now - receivedAt) / intervalMs) : 1;

    const counts: Record<Model, number> = { sedan: 0, hatch: 0, auto: 0, bus: 0, ambulance: 0 };
    let emergencies = 0;

    const draw = (placed: Placed, pose: Pose, braking: boolean) => {
      const { model, vehicle } = placed;
      const index = counts[model];
      if (index >= CAPACITY[model]) return;
      counts[model]++;
      const half = LENGTH[model] / 2;
      tools.object.position.set(pose.x - Math.cos(pose.angle) * half, 0, pose.z + Math.sin(pose.angle) * half);
      tools.object.rotation.set(0, pose.angle, 0);
      tools.object.updateMatrix();
      models[model].forEach((part, p) => {
        const mesh = meshes.current[`${model}${p}`]!;
        mesh.setMatrixAt(index, tools.object.matrix);
        if (part.tint === "paint") {
          mesh.setColorAt(index, tools.color.set(PAINT[model][Math.abs(vehicle.id) % PAINT[model].length]));
        } else if (part.tint === "brake") {
          mesh.setColorAt(index, tools.color.set(braking ? "#ff1d12" : "#6d1410"));
        }
      });
      if (model === "ambulance" && emergencies < AMBULANCES.length) {
        const beacon = beacons.current[emergencies++]!;
        beacon.position.copy(tools.object.position);
        beacon.rotation.copy(tools.object.rotation);
      }
    };

    for (const [id, placed] of current) {
      draw(placed, vehiclePose(previous.get(id), placed, alpha, lanes), placed.vehicle.state === "queued");
    }
    for (const { placed, since } of departing) {
      const travelled = ((now - since) / intervalMs) * 20;
      if (travelled < 200) draw(placed, departurePose(placed, travelled, lanes), false);
    }

    for (const model of MODELS) {
      models[model].forEach((_, p) => {
        const mesh = meshes.current[`${model}${p}`]!;
        mesh.count = counts[model];
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      });
    }

    const flash = Math.floor(clock.elapsedTime * 5) % 2;
    beacons.current.forEach((group, i) => {
      if (!group) return;
      const active = i < emergencies;
      const [left, right, light] = group.children as [Mesh, Mesh, PointLight];
      left.visible = right.visible = active;
      (left.material as MeshBasicMaterial).color.set(flash ? "#ff2020" : "#3a0a0a");
      (right.material as MeshBasicMaterial).color.set(flash ? "#0a1040" : "#2f6bff");
      // lights stay in the scene and are dimmed, so shaders are not rebuilt
      light.intensity = active ? 500 : 0;
      light.color.set(flash ? "#ff2020" : "#2f6bff");
    });
  });

  return (
    <group>
      {MODELS.map((model) =>
        models[model].map((part, p) => (
          <instancedMesh
            key={`${model}${p}`}
            ref={(mesh) => void (meshes.current[`${model}${p}`] = mesh)}
            args={[part.geometry, part.material, CAPACITY[model]]}
            frustumCulled={false}
          />
        )),
      )}
      {AMBULANCES.map((i) => (
        <group key={i} ref={(group) => void (beacons.current[i] = group)}>
          {[0.8, -0.8].map((z) => (
            <mesh key={z} position={[0.4, 4, z]} visible={false}>
              <boxGeometry args={[0.9, 0.7, 1.2]} />
              <meshBasicMaterial toneMapped={false} />
            </mesh>
          ))}
          <pointLight position={[0, 6, 0]} intensity={0} distance={45} decay={1.6} />
        </group>
      ))}
    </group>
  );
}
```

**`frontend/src/components/scene/SpillbackOverlay.tsx`** (create or replace the whole file with this)

```tsx
import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { AdditiveBlending, MeshBasicMaterial } from "three";
import { useSnapshot } from "../../store/simStore";
import type { Network } from "../../types/simulation";
import {
  HEADING,
  JUNCTION_HALF,
  MEDIAN_HALF,
  ROAD_HALF,
  angleOf,
  junctionCentre,
  offsetPoint,
  type LaneGeometry,
} from "../../utils/coordinates";
import Instances, { UNIT_BOX, type Item } from "./Instances";

const SIDE_OF_DIRECTION = { EB: "W", WB: "E", NB: "S", SB: "N" } as const;

/** Glowing strips along the kerb and crossing of a full lane, and a barricade where blocked. */
export default function SpillbackOverlay({ network, lanes }: { network: Network; lanes: Map<string, LaneGeometry> }) {
  const snapshot = useSnapshot();
  const materials = useMemo(
    () => ({
      strip: new MeshBasicMaterial({ color: "#ff4a1f", transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
      post: new MeshBasicMaterial({ toneMapped: false }),
    }),
    [],
  );

  const strips = useMemo(() => {
    const list: Item[] = [];
    for (const state of snapshot?.lanes ?? []) {
      const lane = lanes.get(state.id);
      if (!state.blocked || !lane) continue;
      const r = angleOf(lane.heading.x, lane.heading.z);
      const edge = lane.kind === "R" ? MEDIAN_HALF + 0.5 : ROAD_HALF - 0.8;
      const length = Math.min(90, lane.length);
      list.push({ ...offsetPoint(lane.centre, lane.heading, -JUNCTION_HALF - length / 2, edge), y: 0.8, r, sx: length, sy: 0.5, sz: 1.2 });
      list.push({
        ...offsetPoint(lane.centre, lane.heading, -JUNCTION_HALF + 0.4, lane.kind === "R" ? 3.25 : 10),
        y: 0.2, r, sx: 1.6, sy: 0.2, sz: lane.kind === "R" ? 4.5 : 9,
      });
    }
    return list;
  }, [snapshot, lanes]);

  const block = snapshot?.events.block;
  const barricade = useMemo(() => {
    const junction = block && network.junctions.find((j) => j.id === block.junction_id);
    if (!block || !junction) return [];
    const heading = HEADING[SIDE_OF_DIRECTION[block.direction]];
    const centre = junctionCentre(junction.row, junction.col);
    const r = angleOf(heading.x, heading.z);
    const list: Item[] = [];
    for (let lateral = MEDIAN_HALF + 0.8, n = 0; lateral < ROAD_HALF; lateral += 1.5, n++) {
      list.push({
        ...offsetPoint(centre, heading, -JUNCTION_HALF + 1.6, lateral),
        y: 1.6, r, sx: 0.6, sy: 1.5, sz: 1.5, color: n % 2 ? "#ffffff" : "#ff2b2b",
      });
    }
    return list;
  }, [block?.junction_id, block?.direction, network]);

  useFrame(({ clock }) => {
    materials.strip.opacity = 0.65 + 0.35 * Math.sin(clock.elapsedTime * 5);
  });

  return (
    <group>
      {strips.length > 0 && <Instances key={strips.length} items={strips} geometry={UNIT_BOX} material={materials.strip} />}
      {barricade.length > 0 && <Instances items={barricade} geometry={UNIT_BOX} material={materials.post} />}
    </group>
  );
}
```

**`frontend/src/components/scene/CameraRig.tsx`** (create or replace the whole file with this)

```tsx
import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type ComponentRef } from "react";
import { Vector3 } from "three";
import type { Side } from "../../types/simulation";
import { HEADING, JUNCTION_HALF, junctionCentre, offsetPoint } from "../../utils/coordinates";

export interface View {
  /** 0..8 for J1..J9 */
  junction: number;
  /** side the watched traffic arrives from */
  side: Side;
  /** bumped to fly back after the user has dragged the camera */
  nonce: number;
}

/** Third-person view behind the traffic waiting at a junction, with a smooth flight between views. */
export default function CameraRig({ view }: { view: View }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const goal = useRef({ position: new Vector3(), target: new Vector3(), flying: true, first: true });

  useEffect(() => {
    const centre = junctionCentre(Math.floor(view.junction / 3), view.junction % 3);
    const heading = HEADING[view.side];
    const eye = offsetPoint(centre, heading, -JUNCTION_HALF - 38, 6);
    const look = offsetPoint(centre, heading, 8, 4);
    const g = goal.current;
    g.position.set(eye.x, 13, eye.z);
    g.target.set(look.x, 4.5, look.z);
    g.flying = true;
  }, [view]);

  useFrame((_, delta) => {
    const g = goal.current;
    const orbit = controls.current;
    if (!g.flying || !orbit) return;
    const t = g.first ? 1 : 1 - Math.exp(-3 * delta);
    const remaining = camera.position.distanceTo(g.position);
    // climb while travelling so the flight clears the buildings
    const lift = g.first ? 0 : Math.min(90, remaining * 0.35);
    camera.position.lerp(new Vector3(g.position.x, g.position.y + lift, g.position.z), t);
    orbit.target.lerp(g.target, t);
    orbit.update();
    g.first = false;
    if (remaining < 0.3) g.flying = false;
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enablePan={false}
      maxPolarAngle={Math.PI / 2.12}
      minDistance={25}
      maxDistance={260}
      onStart={() => (goal.current.flying = false)}
    />
  );
}
```

**`frontend/src/components/scene/Stats.tsx`** (create or replace the whole file with this)

```tsx
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";

/** Writes frame rate and draw calls straight into the page once a second. */
export default function Stats() {
  const sample = useRef({ frames: 0, since: performance.now() });

  useFrame(({ gl }) => {
    const s = sample.current;
    s.frames++;
    const now = performance.now();
    if (now - s.since < 1000) return;
    const element = document.getElementById("stats");
    if (element) {
      const fps = Math.round((s.frames * 1000) / (now - s.since));
      element.textContent = `${fps} FPS · ${gl.info.render.calls} draw calls`;
    }
    s.frames = 0;
    s.since = now;
  });

  return null;
}
```

**`frontend/src/components/scene/TrafficScene.tsx`** (create or replace the whole file with this)

```tsx
import { Canvas } from "@react-three/fiber";
import { useMemo } from "react";
import type { Network } from "../../types/simulation";
import { buildGeometry } from "../../utils/coordinates";
import CameraRig, { type View } from "./CameraRig";
import Cityscape from "./Cityscape";
import Gantries from "./Gantries";
import Roads from "./Roads";
import Sky, { HORIZON } from "./Sky";
import SpillbackOverlay from "./SpillbackOverlay";
import Stats from "./Stats";
import Vehicles from "./Vehicles";

export default function TrafficScene({ network, view }: { network: Network; view: View }) {
  const lanes = useMemo(() => buildGeometry(network), [network]);

  return (
    <Canvas dpr={[1, 1.5]} camera={{ fov: 52, near: 1, far: 2500 }}>
      <fog attach="fog" args={[HORIZON, 160, 620]} />
      <hemisphereLight args={["#b9a6ff", "#8a5a48", 1.7]} />
      <directionalLight color="#c4d2ff" position={[-180, 260, 120]} intensity={1.3} />
      <Sky />
      <Roads />
      <Cityscape />
      <Gantries focus={view.junction} side={view.side} />
      <SpillbackOverlay network={network} lanes={lanes} />
      <Vehicles lanes={lanes} />
      <CameraRig view={view} />
      <Stats />
    </Canvas>
  );
}
```

Run `npm test`. Expected: 10 passed.

```powershell
git add frontend
git commit -m "feat: add twilight city scene with gantries and vehicles"
git push
```

### Step 4: side panel and page

**`frontend/src/components/hud/GridRadar.tsx`** (create or replace the whole file with this)

```tsx
import { useEffect, useRef } from "react";
import { useSnapshot } from "../../store/simStore";
import type { JunctionState, Network, Side } from "../../types/simulation";
import { EXTENT, HEADING, angleOf, buildGeometry, junctionCentre, offsetPoint, type Point } from "../../utils/coordinates";

const SIZE = 600;
const SCALE = SIZE / (EXTENT * 2 + 20);
const SIGNAL = { GREEN: "#22e57a", YELLOW: "#ffb300", RED: "#ff3b3b" };
const toCanvas = (p: Point): [number, number] => [SIZE / 2 + p.x * SCALE, SIZE / 2 + p.z * SCALE];

interface Props {
  network: Network;
  junction: number;
  side: Side;
  onSelect: (junction: number) => void;
}

/** Top-down map: queue bars per approach, signal dots, and where the camera is. */
export default function GridRadar({ network, junction, side, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const snapshot = useSnapshot();

  useEffect(() => {
    const c = canvas.current!.getContext("2d")!;
    const line = (a: Point, b: Point, color: string, width: number) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(...toCanvas(a));
      c.lineTo(...toCanvas(b));
      c.stroke();
    };
    c.fillStyle = "#141427";
    c.fillRect(0, 0, SIZE, SIZE);
    for (const at of [0, 1, 2]) {
      const p = junctionCentre(at, at);
      line({ x: -EXTENT, z: p.z }, { x: EXTENT, z: p.z }, "#34344f", 26);
      line({ x: p.x, z: -EXTENT }, { x: p.x, z: EXTENT }, "#34344f", 26);
    }

    const geometry = buildGeometry(network);
    for (const state of snapshot?.lanes ?? []) {
      const lane = geometry.get(state.id);
      if (!lane || state.occupancy <= 0) continue;
      const full = Math.min(1, state.occupancy);
      // drawn a little wider than the real road so it stays readable
      const lateral = lane.kind === "R" ? 6 : 15;
      const stop = offsetPoint(lane.centre, lane.heading, -28, lateral);
      const tail = offsetPoint(lane.centre, lane.heading, -28 - full * (lane.length - 20), lateral);
      line(stop, tail, state.blocked ? "#ff3b3b" : full > 0.5 ? "#ffb300" : "#4cc2ff", 5);
    }

    const states = new Map<string, JunctionState>(snapshot?.junctions.map((j) => [j.id, j]));
    for (let index = 0; index < 9; index++) {
      const centre = junctionCentre(Math.floor(index / 3), index % 3);
      const [x, y] = toCanvas(centre);
      const state = states.get(`J${index + 1}`);
      c.fillStyle = "#20203a";
      c.fillRect(x - 17, y - 17, 34, 34);
      for (const from of ["N", "E", "S", "W"] as Side[]) {
        const axis = from === "E" || from === "W" ? "EW" : "NS";
        const active = state && state.phase.startsWith(axis) && state.signal !== "ALL_RED" ? state : null;
        const [dx, dy] = toCanvas(offsetPoint(centre, HEADING[from], -22, 9));
        c.fillStyle = active ? SIGNAL[active.signal === "GREEN" ? "GREEN" : "YELLOW"] : SIGNAL.RED;
        c.beginPath();
        c.arc(dx, dy, 5.5, 0, Math.PI * 2);
        c.fill();
        // a small "R" tick marks the right-turn phase
        if (active?.phase.endsWith("_R")) {
          c.strokeStyle = "#ffffff";
          c.lineWidth = 2;
          c.stroke();
        }
      }
      c.fillStyle = "#ffffff";
      c.font = "bold 16px system-ui, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(`J${index + 1}`, x, y);
    }

    const centre = junctionCentre(Math.floor(junction / 3), junction % 3);
    const [x, y] = toCanvas(centre);
    c.strokeStyle = "#c084fc";
    c.lineWidth = 4;
    c.strokeRect(x - 30, y - 30, 60, 60);
    const heading = HEADING[side];
    const [ex, ey] = toCanvas(offsetPoint(centre, heading, -85, 9));
    const angle = -angleOf(heading.x, heading.z);
    c.fillStyle = "rgba(192,132,252,0.45)";
    c.beginPath();
    c.moveTo(ex, ey);
    c.arc(ex, ey, 62, angle - 0.5, angle + 0.5);
    c.fill();
  }, [snapshot, network, junction, side]);

  return (
    <canvas
      ref={canvas}
      className="radar"
      width={SIZE}
      height={SIZE}
      aria-label="Top-down map of the 3 by 3 grid"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const cell = (fraction: number) => {
          const world = (fraction - 0.5) * (SIZE / SCALE);
          return Math.max(0, Math.min(2, Math.round(world / junctionCentre(0, 2).x) + 1));
        };
        onSelect(cell((event.clientY - box.top) / box.height) * 3 + cell((event.clientX - box.left) / box.width));
      }}
    />
  );
}
```

**`frontend/src/components/hud/Panel.tsx`** (create or replace the whole file with this)

```tsx
import { useState } from "react";
import { command } from "../../api";
import { useSnapshot } from "../../store/simStore";
import type { Network, Side, Snapshot, WorldName } from "../../types/simulation";
import type { View } from "../scene/CameraRig";
import GridRadar from "./GridRadar";

const SIDES: { side: Side; label: string }[] = [
  { side: "W", label: "Eastbound" },
  { side: "E", label: "Westbound" },
  { side: "S", label: "Northbound" },
  { side: "N", label: "Southbound" },
];
const DIRECTION = { W: "EB", E: "WB", S: "NB", N: "SB" } as const;
const OPPOSITE = { W: "E", E: "W", N: "S", S: "N" } as const;

function Comparison({ snapshot }: { snapshot: Snapshot | null }) {
  const adaptive = snapshot?.metrics.adaptive.mean_delay_s ?? 0;
  const fixed = snapshot?.metrics.fixed.mean_delay_s ?? 0;
  const change = fixed > 0 ? Math.round(((fixed - adaptive) / fixed) * 100) : 0;
  const most = Math.max(adaptive, fixed, 1);
  return (
    <section>
      <h2>Average delay per vehicle</h2>
      {([["Max-Pressure", adaptive, "good"], ["Fixed timer", fixed, "plain"]] as const).map(([name, value, tone]) => (
        <div className="bar" key={name}>
          <span>{name}</span>
          <div><i className={tone} style={{ width: `${(value / most) * 100}%` }} /></div>
          <b>{value.toFixed(1)} s</b>
        </div>
      ))}
      <p className={(snapshot?.tick ?? 0) < 300 ? "verdict" : change >= 0 ? "verdict good" : "verdict bad"}>
        {(snapshot?.tick ?? 0) < 300
          ? "Warming up: early numbers swing a lot"
          : `Max-Pressure is ${Math.abs(change)}% ${change >= 0 ? "lower" : "higher"} than the fixed timer`}
      </p>
    </section>
  );
}

interface Props {
  network: Network | null;
  view: View;
  onView: (junction: number, side: Side) => void;
  world: WorldName;
  onWorld: (world: WorldName) => void;
  connected: boolean;
}

export default function Panel({ network, view, onView, world, onWorld, connected }: Props) {
  const snapshot = useSnapshot();
  const [error, setError] = useState("");
  const send = (path: string, body?: object) => {
    setError("");
    command(path, body).catch((reason: Error) => setError(reason.message));
  };

  const name = `J${view.junction + 1}`;
  const lineNumber = view.side === "W" || view.side === "E" ? Math.floor(view.junction / 3) + 1 : (view.junction % 3) + 1;
  const rush = snapshot?.events.rush_hour_s_left ?? 0;
  const block = snapshot?.events.block;

  return (
    <aside className="panel">
      <header>
        <h1>Adaptive Traffic Corridor</h1>
        <span className={connected ? "badge" : "badge bad"}>
          {connected ? `tick ${snapshot?.tick ?? 0} · ${snapshot?.vehicles.length ?? 0} vehicles` : "disconnected"}
        </span>
      </header>

      <div className="row">
        <button className="primary" onClick={() => send(`sim/${snapshot?.running ? "pause" : "start"}`)}>
          {snapshot?.running ? "Pause" : "Start"}
        </button>
        <button onClick={() => send("sim/reset", { seed: 42 })}>Reset</button>
      </div>
      <div className="row">
        {(["adaptive", "fixed"] as WorldName[]).map((option) => (
          <button key={option} className={world === option ? "active" : ""} onClick={() => onWorld(option)}>
            {option === "adaptive" ? "Max-Pressure" : "Fixed timer"}
          </button>
        ))}
      </div>

      <section>
        <h2>Chaos</h2>
        <button className="chaos" onClick={() => send("chaos/rush-hour", { direction: "EB", duration_s: 180 })}>
          Rush-hour surge, eastbound {rush > 0 && <em>{rush} s</em>}
        </button>
        <button className="chaos" onClick={() => send("chaos/block-junction", { junction_id: name, direction: DIRECTION[view.side], duration_s: 120 })}>
          Block {name} {block && <em>{block.junction_id} · {block.s_left} s</em>}
        </button>
        <button className="chaos" onClick={() => send("chaos/ambulance", { entry: `${view.side}${lineNumber}`, exit: `${OPPOSITE[view.side]}${lineNumber}` })}>
          Dispatch ambulance through {name}
        </button>
        {error && <p className="verdict bad">{error}</p>}
      </section>

      <Comparison snapshot={snapshot} />

      {network && (
        <GridRadar network={network} junction={view.junction} side={view.side} onSelect={(j) => onView(j, view.side)} />
      )}

      <section>
        <h2>Camera</h2>
        <div className="junctions">
          {Array.from({ length: 9 }, (_, i) => (
            <button key={i} className={view.junction === i ? "active" : ""} onClick={() => onView(i, view.side)}>
              J{i + 1}
            </button>
          ))}
        </div>
        <div className="row">
          {SIDES.map(({ side, label }) => (
            <button key={side} className={view.side === side ? "active small" : "small"} onClick={() => onView(view.junction, side)}>
              {label}
            </button>
          ))}
        </div>
      </section>

      <footer id="stats">– FPS</footer>
    </aside>
  );
}
```

**`frontend/src/App.tsx`** (create or replace the whole file with this)

```tsx
import { useEffect, useState } from "react";
import { fetchNetwork } from "./api";
import Panel from "./components/hud/Panel";
import type { View } from "./components/scene/CameraRig";
import TrafficScene from "./components/scene/TrafficScene";
import { useTrafficSocket } from "./hooks/useTrafficSocket";
import type { Network, Side, WorldName } from "./types/simulation";

export default function App() {
  const [network, setNetwork] = useState<Network | null>(null);
  const [world, setWorld] = useState<WorldName>("adaptive");
  const [view, setView] = useState<View>({ junction: 4, side: "W", nonce: 0 });
  const connected = useTrafficSocket(world);

  // Retry until the API is up.
  useEffect(() => {
    if (network) return;
    let timer: number | undefined;
    const load = () => {
      fetchNetwork().then(setNetwork).catch(() => (timer = window.setTimeout(load, 2000)));
    };
    load();
    return () => window.clearTimeout(timer);
  }, [network]);

  const look = (junction: number, side: Side) => setView((v) => ({ junction, side, nonce: v.nonce + 1 }));

  return (
    <div className="layout">
      <main>{network && <TrafficScene network={network} view={view} />}</main>
      <Panel network={network} view={view} onView={look} world={world} onWorld={setWorld} connected={connected} />
    </div>
  );
}
```

**`frontend/src/main.tsx`** (create or replace the whole file with this)

```tsx
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(<App />);
```

**`frontend/src/styles.css`** (create or replace the whole file with this)

```css
html,
body,
#root {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: #141631;
  color: #ecebff;
  font-family: system-ui, sans-serif;
}

.layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(300px, 27vw, 420px);
  height: 100%;
}

main {
  min-height: 0;
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding: 12px;
  overflow-y: auto;
  background: #15142b;
  border-left: 1px solid #34315a;
}

.panel h1 {
  margin: 0 0 6px;
  font-size: 17px;
}

.panel h2 {
  margin: 0 0 6px;
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #a5a0d0;
}

.panel section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.row {
  display: flex;
  gap: 6px;
}

.row > button {
  flex: 1;
}

.panel button,
.badge {
  padding: 8px 10px;
  border: 1px solid #423e70;
  border-radius: 8px;
  background: #201e3d;
  color: inherit;
  font: inherit;
  font-size: 13px;
}

.panel button {
  cursor: pointer;
}

.panel button:hover {
  border-color: #c084fc;
}

.panel button.active,
.panel button.primary {
  background: #7c3aed;
  border-color: #a78bfa;
}

.panel button.small {
  padding: 6px 2px;
  font-size: 11px;
}

.panel button.chaos {
  text-align: left;
}

.chaos em {
  float: right;
  color: #ffb86b;
  font-style: normal;
}

.badge {
  display: inline-block;
  padding: 3px 8px;
  font-size: 12px;
}

.badge.bad {
  border-color: #ef4444;
  color: #fca5a5;
}

.junctions {
  display: grid;
  grid-template-columns: repeat(9, 1fr);
  gap: 4px;
}

.junctions button {
  padding: 6px 0;
  font-size: 11px;
}

.radar {
  flex-shrink: 0;
  align-self: center;
  width: 100%;
  max-width: 270px;
  border: 1px solid #34315a;
  border-radius: 10px;
  cursor: pointer;
}

.bar {
  display: grid;
  grid-template-columns: 90px 1fr 56px;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}

.bar div {
  height: 8px;
  border-radius: 4px;
  background: #2a2850;
}

.bar i {
  display: block;
  height: 100%;
  border-radius: 4px;
  background: #8b8fb5;
  transition: width 0.4s;
}

.bar i.good {
  background: #22e57a;
}

.bar b {
  text-align: right;
}

.verdict {
  margin: 0;
  font-size: 12px;
  color: #a5a0d0;
}

.verdict.good {
  color: #6ee7a8;
}

.verdict.bad {
  color: #ffa8a8;
}

#stats {
  font-size: 11px;
  color: #8a86b5;
}

@media (max-width: 800px) {
  .layout {
    grid-template-columns: 1fr;
    grid-template-rows: 60vh 40vh;
  }
}
```

Run:
```powershell
npm test
npm run build
```
Expected: 10 tests pass and the build succeeds. The warning about a chunk over 500 kB is normal.

**You run this part** (not opencode), from the repository root:
```powershell
docker compose up -d
cd frontend
npm run dev
```
Open `http://localhost:5173` and click **Start**.

| # | Check | Pass |
|---|---|---|
| 1 | Street view behind J5 traffic, side panel with the grid map | [ ] |
| 2 | J1 to J9 buttons, map clicks and the four directions fly the camera | [ ] |
| 3 | Signal heads and map dots change together | [ ] |
| 4 | Cars queue behind the stop line without overlapping | [ ] |
| 5 | **Dispatch ambulance**: flashing beacons, and it gets green | [ ] |
| 6 | **Block** then **Rush-hour**: barricade appears, full lanes turn red on the map and glow at the kerb | [ ] |
| 7 | **Fixed timer** switches worlds; the delay comparison shows after tick 300 | [ ] |
| 8 | `docker compose stop api` shows "disconnected"; `start api` reconnects | [ ] |
| 9 | FPS (bottom of the panel) while looking at J5 with rush hour on. Note FPS and vehicle count | [ ] |

```powershell
git add frontend
git commit -m "feat: add side panel with grid map, camera and chaos controls"
git push
```

## Part C: prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely before doing anything.
The current phase is PHASE_4B.md. It supersedes PHASE_4.md. Implement Part B exactly,
one step at a time.

- Copy the given code exactly. No own design, renaming, styling changes, improvements or refactors.
- Create or replace only the files named in the current step (npm install writes package-lock.json).
- Do not delete files; I have already removed the old ones.
- Add no dependency and change no version. Never run "npm audit fix" or "npm update".
- Do not start "npm run dev", the API or Docker; I run those checks myself.
- On ANY issue (failed install, type error, failing test, unexpected file), STOP, report the
  exact output, give at most two options, and wait for my decision. Do not solve it yourself.
- No git commands that change the repository.

First reply with your plan only and wait for "Approved". Stop after each step so I can commit.
At every stop, summarise: files created, files modified, commands with real output, test
results, results next to the expected values, deviations, open questions.
```
