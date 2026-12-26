import { describe, expect, it } from "vitest";
import { addPoint, type DelayPoint } from "./history";

const point = (tick: number): DelayPoint => ({ tick, adaptive: 1, fixed: 2 });

describe("delay history", () => {
  it("keeps one point every five ticks", () => {
    let history: DelayPoint[] = [];
    for (let tick = 1; tick <= 20; tick++) history = addPoint(history, point(tick));
    expect(history.map((p) => p.tick)).toEqual([1, 6, 11, 16]);
  });

  it("starts again when the simulation is reset", () => {
    expect(addPoint([point(100)], point(0))).toEqual([point(0)]);
  });

  it("drops the oldest points", () => {
    let history: DelayPoint[] = [];
    for (let tick = 0; tick < 2000; tick += 5) history = addPoint(history, point(tick));
    expect(history).toHaveLength(240);
    expect(history.at(-1)!.tick).toBe(1995);
  });
});
