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
