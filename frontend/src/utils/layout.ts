import type { VehicleState } from "../types/simulation";
import type { LaneGeometry } from "./coordinates";

export type Model = "sedan" | "hatch" | "auto" | "bus" | "ambulance";

export const LENGTH: Record<Model, number> = { sedan: 6, hatch: 5.4, auto: 4.4, bus: 11.5, ambulance: 6.8 };
export const GAP = 1.4;

/** Looks only: the simulation treats every non-ambulance as the same car. */
export function modelOf(vehicle: VehicleState): Model {
  if (vehicle.type === "ambulance") return "ambulance";
  const n = Math.abs(vehicle.id);
  if (n % 15 === 0) return "bus";
  if (n % 5 === 1) return "auto";
  return n % 2 ? "hatch" : "sedan";
}

export interface Placed {
  vehicle: VehicleState;
  model: Model;
  sub: 0 | 1;
  /** Drawn position of the front bumper, metres from the lane start. */
  s: number;
}

/**
 * Turns simulation positions into drawn positions. The simulation spaces queued cars 7 m
 * apart and lets moving cars share a position, so vehicles are pushed back far enough never
 * to overlap, and never move backwards while they stay on a lane.
 */
export function layout(
  vehicles: VehicleState[],
  previous: Map<number, Placed>,
  lanes: Map<string, LaneGeometry>,
): Map<number, Placed> {
  const byLane = new Map<string, VehicleState[]>();
  for (const vehicle of vehicles) {
    if (!lanes.has(vehicle.lane)) continue;
    const list = byLane.get(vehicle.lane);
    if (list) list.push(vehicle);
    else byLane.set(vehicle.lane, [vehicle]);
  }

  const result = new Map<number, Placed>();
  for (const [laneId, list] of byLane) {
    const before = (v: VehicleState) => {
      const old = previous.get(v.id);
      return old && old.vehicle.lane === laneId ? old : undefined;
    };
    list.sort(
      (a, b) =>
        b.pos_m - a.pos_m || (before(b)?.s ?? -1) - (before(a)?.s ?? -1) || Math.abs(a.id) - Math.abs(b.id),
    );
    // The furthest forward the next front bumper may be, per painted lane.
    const limit: [number, number] = [Infinity, Infinity];
    for (const vehicle of list) {
      const model = modelOf(vehicle);
      const old = before(vehicle);
      let sub: 0 | 1 = 0;
      if (lanes.get(laneId)!.kind === "TL") sub = old ? old.sub : limit[0] >= limit[1] ? 0 : 1;
      const s = Math.min(old ? Math.max(vehicle.pos_m, old.s) : vehicle.pos_m, limit[sub]);
      limit[sub] = s - LENGTH[model] - GAP;
      result.set(vehicle.id, { vehicle, model, sub, s });
    }
  }
  return result;
}
