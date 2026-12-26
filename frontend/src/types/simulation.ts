export type WorldName = "adaptive" | "fixed";
export type Side = "N" | "E" | "S" | "W";
export type LaneKind = "TL" | "R";
export type Phase = "EW_TL" | "EW_R" | "NS_TL" | "NS_R";
export type SignalState = "GREEN" | "YELLOW" | "ALL_RED";

export interface NetworkJunction {
  id: string;
  row: number;
  col: number;
}

export interface NetworkLane {
  id: string;
  from: string;
  to: string;
  side: Side;
  kind: LaneKind;
  length_m: number;
  capacity: number;
}

export interface Network {
  junctions: NetworkJunction[];
  lanes: NetworkLane[];
}

export interface PhaseInfo {
  phase: Phase;
  queue: number;
  /** null under the fixed timer, which does not look at traffic */
  pressure: number | null;
  waiting_s: number;
  /** vehicles are waiting but the road ahead is full */
  held: boolean;
}

export interface Decision {
  tick: number;
  from_phase: Phase;
  to_phase: Phase;
  reason: string;
  phases: PhaseInfo[];
}

export interface JunctionState {
  id: string;
  phase: Phase;
  signal: SignalState;
  elapsed_s: number;
  reason: string;
  phases: PhaseInfo[];
  log: Decision[];
}

export interface LaneState {
  id: string;
  queue: number;
  occupancy: number;
  backlog: number;
  blocked: boolean;
}

export interface VehicleState {
  id: number;
  type: "car" | "ambulance";
  lane: string;
  next: string | null;
  pos_m: number;
  state: "moving" | "queued";
}

export interface WorldMetrics {
  mean_delay_s: number;
  throughput: number;
  generated: number;
  backlog: number;
  gridlock_count: number;
}

export interface Snapshot {
  tick: number;
  run_id: string;
  running: boolean;
  speed: number;
  world: WorldName;
  junctions: JunctionState[];
  lanes: LaneState[];
  vehicles: VehicleState[];
  metrics: Record<WorldName, WorldMetrics>;
  events: {
    rush_hour_s_left: number;
    rush_hour_direction: "EB" | "WB" | "NB" | "SB";
    block: { junction_id: string; direction: "EB" | "WB" | "NB" | "SB"; s_left: number } | null;
  };
}
