import { useSyncExternalStore } from "react";
import type { Snapshot } from "../types/simulation";

export interface Frames {
  previous: Snapshot | null;
  current: Snapshot | null;
  receivedAt: number;
  intervalMs: number;
}

/** The 3D scene reads this every frame without re-rendering React. */
export const frames: Frames = { previous: null, current: null, receivedAt: 0, intervalMs: 1000 };

let latest: Snapshot | null = null;
const listeners = new Set<() => void>();

export function pushSnapshot(snapshot: Snapshot, now: number): void {
  const current = frames.current;
  const sameStream =
    current !== null && current.run_id === snapshot.run_id && current.world === snapshot.world;

  if (!sameStream || snapshot.tick < current.tick) {
    frames.previous = null;
    frames.receivedAt = now;
  } else if (snapshot.tick > current.tick) {
    frames.previous = current;
    const gap = (now - frames.receivedAt) / (snapshot.tick - current.tick);
    // Ignore long gaps (pause, hidden tab); smooth the rest.
    if (gap < 3000) frames.intervalMs = 0.8 * frames.intervalMs + 0.2 * gap;
    frames.receivedAt = now;
  }
  frames.current = snapshot;
  latest = snapshot;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Latest snapshot, for React components that change once per tick. */
export function useSnapshot(): Snapshot | null {
  return useSyncExternalStore(subscribe, () => latest);
}
