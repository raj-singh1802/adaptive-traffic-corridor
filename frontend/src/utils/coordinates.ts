import type { LaneKind, Network, NetworkLane, Side } from "../types/simulation";

// World units are metres. x points east, z points south. Traffic keeps left.
export const LINK_LENGTH = 210;
export const ENTRY_LENGTH = 140;
export const JUNCTION_HALF = 20; // centre of a junction to its stop lines
export const SPACING = LINK_LENGTH + 2 * JUNCTION_HALF;
export const MEDIAN_HALF = 1;
export const LANE_WIDTH = 4.5;
export const ROAD_HALF = MEDIAN_HALF + 3 * LANE_WIDTH;
export const EXTENT = SPACING + JUNCTION_HALF + ENTRY_LENGTH;
export const ROAD_LINES = [-SPACING, 0, SPACING];

/** Painted lanes counted from the median: 0 is right-turn, 1 and 2 carry through and left. */
export const laneCentre = (index: number) => MEDIAN_HALF + LANE_WIDTH * (index + 0.5);

/** The simulation has one through/left queue; it is drawn across two painted lanes. */
export const lateralOffset = (kind: LaneKind, sub: 0 | 1) =>
  kind === "R" ? laneCentre(0) : laneCentre(1 + sub);

export interface Point {
  x: number;
  z: number;
}

/** Direction of travel for traffic arriving from each side. */
export const HEADING: Record<Side, Point> = {
  N: { x: 0, z: 1 },
  E: { x: -1, z: 0 },
  S: { x: 0, z: -1 },
  W: { x: 1, z: 0 },
};

/** Unit vector to the driver's left. */
export function leftOf(heading: Point): Point {
  return { x: heading.z, z: -heading.x };
}

/** Rotation about y for a model that faces +x. */
export const angleOf = (dx: number, dz: number) => Math.atan2(-dz, dx);

/** A point given as distance past `origin` along `heading`, and distance to the left of it. */
export function offsetPoint(origin: Point, heading: Point, along: number, lateral: number): Point {
  const left = leftOf(heading);
  return {
    x: origin.x + heading.x * along + left.x * lateral,
    z: origin.z + heading.z * along + left.z * lateral,
  };
}

export function junctionCentre(row: number, col: number): Point {
  return { x: (col - 1) * SPACING, z: (row - 1) * SPACING };
}

export interface LaneGeometry {
  id: string;
  side: Side;
  kind: LaneKind;
  row: number;
  col: number;
  centre: Point;
  heading: Point;
  length: number;
}

export function laneGeometry(lane: NetworkLane, row: number, col: number): LaneGeometry {
  return {
    id: lane.id,
    side: lane.side,
    kind: lane.kind,
    row,
    col,
    centre: junctionCentre(row, col),
    heading: HEADING[lane.side],
    length: lane.length_m,
  };
}

/** `pos` is metres from the start of the lane; `lane.length` is the stop line. */
export function pointOnLane(lane: LaneGeometry, pos: number, lateral: number): Point {
  return offsetPoint(lane.centre, lane.heading, pos - lane.length - JUNCTION_HALF, lateral);
}

export function buildGeometry(network: Network): Map<string, LaneGeometry> {
  const junctions = new Map(network.junctions.map((j) => [j.id, j]));
  return new Map(
    network.lanes.map((lane) => {
      const junction = junctions.get(lane.to)!;
      return [lane.id, laneGeometry(lane, junction.row, junction.col)];
    }),
  );
}
