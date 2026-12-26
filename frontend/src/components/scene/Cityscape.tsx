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
