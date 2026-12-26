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
