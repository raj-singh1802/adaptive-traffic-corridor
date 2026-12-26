export interface DelayPoint {
  tick: number;
  adaptive: number;
  fixed: number;
}

const EVERY = 5; // ticks between points
const LIMIT = 240; // 20 simulated minutes

/** Adds a point to the delay history. Returns the same array when nothing changes. */
export function addPoint(history: DelayPoint[], point: DelayPoint): DelayPoint[] {
  const last = history.at(-1);
  if (last && point.tick < last.tick) return [point];
  if (last && point.tick - last.tick < EVERY) return history;
  return [...history, point].slice(-LIMIT);
}
