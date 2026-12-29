# Phase 4E: solid fourth gantry with two-sided lamps

The nearest gantry is solid like the others, with lamps and a name board on both faces. The default
camera is higher so the gantry does not cover the junction. Frontend only, three files.

## Part A: your steps

1. Commit the Phase 4D change if you have not:
```powershell
git add frontend/src/components/scene/Gantries.tsx
git commit -m "fix: show all four signal gantries at the watched junction"
git push
```
2. Move `Current plan\PHASE_4D.md` to `docs\`, save this file as `Current plan\PHASE_4E.md`, then:
```powershell
git add "Current plan" docs
git commit -m "docs: start phase 4e"
git push
```

## Part B: implementation

### Step 1

**`frontend/src/components/scene/Gantries.tsx`** (replace the whole file with this)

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
import { useSignals } from "../../store/simStore";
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
const LAMPS = 12; // two faces of two three-lamp heads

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

function structure() {
  const steel: Item[] = [];
  const housings: Item[] = [];
  const boards: Item[][] = NAMES.map(() => []);
  for (const a of APPROACHES) {
    const { at, r } = frame(a);
    const middle = (MEDIAN_HALF + ROAD_HALF) / 2;
    for (const post of [0, ROAD_HALF + 1.2]) steel.push({ ...at(post), y: (HEIGHT + 3) / 2, sx: 0.7, sy: HEIGHT + 3, sz: 0.7 });
    for (const y of [HEIGHT + 1.4, HEIGHT + 3]) steel.push({ ...at(middle), y, r, sx: 0.45, sy: 0.45, sz: ROAD_HALF + 1.2 });
    for (let lateral = 2; lateral < ROAD_HALF; lateral += 2.6) {
      steel.push({ ...at(lateral), y: HEIGHT + 2.2, r, sx: 0.25, sy: 1.6, sz: 0.25 });
    }
    housings.push({ ...at(laneCentre(0)), y: HEIGHT, r, sx: 0.9, sy: 2, sz: 4.4 });
    housings.push({ ...at((laneCentre(1) + laneCentre(2)) / 2), y: HEIGHT, r, sx: 0.9, sy: 2.4, sz: 6.4 });
    // one board on each face, so it reads from both sides
    boards[a.index].push({ ...at(middle + 1, JUNCTION_HALF + 2.5), y: HEIGHT + 4.4, r: r - Math.PI / 2 });
    boards[a.index].push({ ...at(middle + 1, JUNCTION_HALF + 3.5), y: HEIGHT + 4.4, r: r + Math.PI / 2 });
  }
  return { steel, housings, boards };
}

export default function Gantries({ focus }: { focus: number }) {
  const signals = useSignals();
  const lenses = useRef<InstancedMesh>(null);
  const halos = useRef<InstancedMesh>(null);
  const pools = useRef<InstancedMesh>(null);
  const lights = useRef<(PointLight | null)[]>([]);
  const items = useMemo(structure, []);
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

  // per approach and face: right-turn (red, amber, green), then through (red, amber, green)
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
          // face 0 looks at the approaching drivers, face 1 is the back
          [0, 1].forEach((face) => {
            const index = i * LAMPS + face * 6 + h * 3 + lamp;
            const out = face === 0 ? -1 : 1;
            // red stays on the viewer's right on both faces
            const lateral = head.middle + out * slot * head.step;
            const p = at(lateral, JUNCTION_HALF + 3 + out * 0.5);
            object.position.set(p.x, HEIGHT, p.z);
            object.rotation.set(0, r, 0);
            // flattened, so the two faces do not poke through each other
            object.scale.set(head.scale * 0.4, head.scale, head.scale);
            object.updateMatrix();
            lenses.current!.setMatrixAt(index, object.matrix);
            object.position.set(p.x + heading.x * out * 0.5, HEIGHT, p.z + heading.z * out * 0.5);
            object.rotation.set(0, r + (out * Math.PI) / 2, 0);
            object.scale.setScalar(head.scale);
            object.updateMatrix();
            halos.current!.setMatrixAt(index, object.matrix);
          });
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
  }, []);

  useLayoutEffect(() => {
    const states = new Map<string, JunctionState>(signals?.map((j) => [j.id, j]));
    const color = new Color();
    APPROACHES.forEach((a, i) => {
      const state = states.get(a.junction);
      (["R", "TL"] as const).forEach((kind, h) => {
        const signal = state?.phase === `${a.axis}_${kind}` ? state.signal : "ALL_RED";
        const active = signal === "GREEN" ? 2 : signal === "YELLOW" ? 1 : 0;
        const value = [COLORS.RED, COLORS.YELLOW, COLORS.GREEN][active];
        for (let lamp = 0; lamp < 3; lamp++) {
          for (const face of [0, 1]) {
            const index = i * LAMPS + face * 6 + h * 3 + lamp;
            lenses.current!.setColorAt(index, color.set(lamp === active ? value : COLORS.OFF));
            // additive blending: black is invisible
            halos.current!.setColorAt(index, color.set(lamp === active ? value : "#000000"));
          }
        }
        pools.current!.setColorAt(i * 2 + h, color.set(value));
      });
    });
    [lenses, halos, pools].forEach((mesh) => {
      if (mesh.current!.instanceColor) mesh.current!.instanceColor.needsUpdate = true;
    });
  }, [signals]);

  // Real coloured light only at the watched junction: four lights, whatever the grid size.
  useFrame(() => {
    const state = signals?.find((j) => j.id === `J${focus + 1}`);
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
      <instancedMesh ref={lenses} args={[assets.lens, assets.lit, count * LAMPS]} frustumCulled={false} />
      <instancedMesh ref={halos} args={[assets.halo, assets.halos, count * LAMPS]} frustumCulled={false} />
      <instancedMesh ref={pools} args={[UNIT_FLAT, assets.pools, count * 2]} frustumCulled={false} />
      {[0, 1, 2, 3].map((i) => (
        <pointLight key={i} ref={(light) => void (lights.current[i] = light)} intensity={160} distance={34} decay={1.6} />
      ))}
    </group>
  );
}
```

**`frontend/src/components/scene/TrafficScene.tsx`** (replace the whole file with this)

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
      <Gantries focus={view.junction} />
      <SpillbackOverlay network={network} lanes={lanes} />
      <Vehicles lanes={lanes} />
      <CameraRig view={view} />
      <Stats />
    </Canvas>
  );
}
```

**`frontend/src/components/scene/CameraRig.tsx`** (replace the whole file with this)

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
    const eye = offsetPoint(centre, heading, -JUNCTION_HALF - 42, 6);
    const look = offsetPoint(centre, heading, 8, 4);
    const g = goal.current;
    g.position.set(eye.x, 23, eye.z);
    g.target.set(look.x, 4, look.z);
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

From `frontend/`: `npm test` (expected 10 passed), then `npm run build` (expected success).

**You check:** at J5, pick each of the four directions. All four gantries are solid, lit on the side you see,
and you can see the road beyond the nearest one.

```powershell
git add frontend/src/components/scene
git commit -m "fix: make the near gantry solid with two-sided signals"
git push
```

## Part C: prompt for opencode

```text
Read AGENTS.md and every file in "Current plan/" completely. The current phase is PHASE_4E.md.
Earlier phase files are finished; do not apply anything from them. Replace only the three files
named in Step 1, copying them exactly from PHASE_4E.md. Run npm test and npm run build. Add no
dependency, run no git commands that change the repository, and stop on any error with the
full output. Then give your summary.
```
