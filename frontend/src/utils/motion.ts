import {
  JUNCTION_HALF,
  angleOf,
  laneCentre,
  lateralOffset,
  leftOf,
  offsetPoint,
  pointOnLane,
  type LaneGeometry,
  type Point,
} from "./coordinates";
import type { Placed } from "./layout";

export interface Pose {
  x: number;
  z: number;
  angle: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.z - a.z);

/** Point and direction on the curve from `a` (heading `ha`) to `b` (heading `hb`). */
function curvePose(a: Point, ha: Point, b: Point, hb: Point, t: number): Pose {
  const straight = ha.x * hb.x + ha.z * hb.z !== 0;
  const c = straight
    ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }
    : ha.x !== 0
      ? { x: b.x, z: a.z }
      : { x: a.x, z: b.z };
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    z: u * u * a.z + 2 * u * t * c.z + t * t * b.z,
    angle: angleOf(u * (c.x - a.x) + t * (b.x - c.x), u * (c.z - a.z) + t * (b.z - c.z)),
  };
}

function lanePose(lane: LaneGeometry, s: number, lateral: number): Pose {
  return { ...pointOnLane(lane, s, lateral), angle: angleOf(lane.heading.x, lane.heading.z) };
}

/** Front bumper pose, `alpha` (0..1) of the way from the previous tick to the current one. */
export function vehiclePose(
  previous: Placed | undefined,
  current: Placed,
  alpha: number,
  lanes: Map<string, LaneGeometry>,
): Pose {
  const lane = lanes.get(current.vehicle.lane)!;
  const lateral = lateralOffset(lane.kind, current.sub);
  if (!previous) return lanePose(lane, current.s, lateral);
  if (previous.vehicle.lane === current.vehicle.lane) {
    return lanePose(lane, lerp(previous.s, current.s, alpha), lateral);
  }
  if (previous.vehicle.next !== current.vehicle.lane) return lanePose(lane, current.s, lateral);

  const old = lanes.get(previous.vehicle.lane)!;
  const oldLateral = lateralOffset(old.kind, previous.sub);
  const from = pointOnLane(old, old.length, oldLateral);
  const to = pointOnLane(lane, 0, lateral);
  const toStopLine = old.length - previous.s;
  const crossing = distance(from, to);
  const travelled = alpha * (toStopLine + crossing + current.s);
  if (travelled < toStopLine) return lanePose(old, previous.s + travelled, oldLateral);
  if (travelled < toStopLine + crossing) {
    return curvePose(from, old.heading, to, lane.heading, (travelled - toStopLine) / crossing);
  }
  return lanePose(lane, travelled - toStopLine - crossing, lateral);
}

/**
 * Cosmetic drive-off for a vehicle that has just left the grid. The backend sends no
 * positions on exit roads, so the direction is worked out from the lane and junction.
 */
export function departurePose(last: Placed, travelled: number, lanes: Map<string, LaneGeometry>): Pose {
  const lane = lanes.get(last.vehicle.lane)!;
  const h = lane.heading;
  const straightLeavesGrid = lane.row + h.z < 0 || lane.row + h.z > 2 || lane.col + h.x < 0 || lane.col + h.x > 2;
  const left = leftOf(h);
  const exit = lane.kind === "R" ? { x: -left.x, z: -left.z } : straightLeavesGrid ? h : left;

  const lateral = lateralOffset(lane.kind, last.sub);
  const from = pointOnLane(lane, lane.length, lateral);
  const to = offsetPoint(lane.centre, exit, JUNCTION_HALF, laneCentre(1));
  const approach = lane.length - last.s;
  const crossing = distance(from, to);
  if (travelled < approach) return lanePose(lane, last.s + travelled, lateral);
  if (travelled < approach + crossing) return curvePose(from, h, to, exit, (travelled - approach) / crossing);
  const beyond = travelled - approach - crossing;
  return { x: to.x + exit.x * beyond, z: to.z + exit.z * beyond, angle: angleOf(exit.x, exit.z) };
}
