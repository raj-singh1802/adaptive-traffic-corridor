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
