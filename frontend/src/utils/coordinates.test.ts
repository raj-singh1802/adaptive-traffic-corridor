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
