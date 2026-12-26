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
