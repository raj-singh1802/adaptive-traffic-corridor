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
