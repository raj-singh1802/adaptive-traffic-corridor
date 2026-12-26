import { useEffect, useRef } from "react";
import { useSignals, useSnapshot } from "../../store/simStore";
import type { JunctionState, Network, Side } from "../../types/simulation";
import { EXTENT, HEADING, angleOf, buildGeometry, junctionCentre, offsetPoint, type Point } from "../../utils/coordinates";

const SIZE = 600;
const SCALE = SIZE / (EXTENT * 2 + 20);
const SIGNAL = { GREEN: "#22e57a", YELLOW: "#ffb300", RED: "#ff3b3b" };
const toCanvas = (p: Point): [number, number] => [SIZE / 2 + p.x * SCALE, SIZE / 2 + p.z * SCALE];

interface Props {
  network: Network;
  junction: number;
  side: Side;
  onSelect: (junction: number) => void;
}

/** Top-down map: queue bars per approach, signal dots, and where the camera is. */
export default function GridRadar({ network, junction, side, onSelect }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const snapshot = useSnapshot();
  const signals = useSignals();

  useEffect(() => {
    const c = canvas.current!.getContext("2d")!;
    const line = (a: Point, b: Point, color: string, width: number) => {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(...toCanvas(a));
      c.lineTo(...toCanvas(b));
      c.stroke();
    };
    c.fillStyle = "#141427";
    c.fillRect(0, 0, SIZE, SIZE);
    for (const at of [0, 1, 2]) {
      const p = junctionCentre(at, at);
      line({ x: -EXTENT, z: p.z }, { x: EXTENT, z: p.z }, "#34344f", 26);
      line({ x: p.x, z: -EXTENT }, { x: p.x, z: EXTENT }, "#34344f", 26);
    }

    const geometry = buildGeometry(network);
    for (const state of snapshot?.lanes ?? []) {
      const lane = geometry.get(state.id);
      if (!lane || state.occupancy <= 0) continue;
      const full = Math.min(1, state.occupancy);
      // drawn a little wider than the real road so it stays readable
      const lateral = lane.kind === "R" ? 6 : 15;
      const stop = offsetPoint(lane.centre, lane.heading, -28, lateral);
      const tail = offsetPoint(lane.centre, lane.heading, -28 - full * (lane.length - 20), lateral);
      line(stop, tail, state.blocked ? "#ff3b3b" : full > 0.5 ? "#ffb300" : "#4cc2ff", 5);
    }

    const states = new Map<string, JunctionState>(signals?.map((j) => [j.id, j]));
    for (let index = 0; index < 9; index++) {
      const centre = junctionCentre(Math.floor(index / 3), index % 3);
      const [x, y] = toCanvas(centre);
      const state = states.get(`J${index + 1}`);
      c.fillStyle = "#20203a";
      c.fillRect(x - 17, y - 17, 34, 34);
      for (const from of ["N", "E", "S", "W"] as Side[]) {
        const axis = from === "E" || from === "W" ? "EW" : "NS";
        const active = state && state.phase.startsWith(axis) && state.signal !== "ALL_RED" ? state : null;
        const [dx, dy] = toCanvas(offsetPoint(centre, HEADING[from], -22, 9));
        c.fillStyle = active ? SIGNAL[active.signal === "GREEN" ? "GREEN" : "YELLOW"] : SIGNAL.RED;
        c.beginPath();
        c.arc(dx, dy, 5.5, 0, Math.PI * 2);
        c.fill();
        // a small "R" tick marks the right-turn phase
        if (active?.phase.endsWith("_R")) {
          c.strokeStyle = "#ffffff";
          c.lineWidth = 2;
          c.stroke();
        }
      }
      c.fillStyle = "#ffffff";
      c.font = "bold 16px system-ui, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(`J${index + 1}`, x, y);
    }

    const centre = junctionCentre(Math.floor(junction / 3), junction % 3);
    const [x, y] = toCanvas(centre);
    c.strokeStyle = "#c084fc";
    c.lineWidth = 4;
    c.strokeRect(x - 30, y - 30, 60, 60);
    const heading = HEADING[side];
    const [ex, ey] = toCanvas(offsetPoint(centre, heading, -85, 9));
    const angle = -angleOf(heading.x, heading.z);
    c.fillStyle = "rgba(192,132,252,0.45)";
    c.beginPath();
    c.moveTo(ex, ey);
    c.arc(ex, ey, 62, angle - 0.5, angle + 0.5);
    c.fill();
  }, [snapshot, signals, network, junction, side]);

  return (
    <canvas
      ref={canvas}
      className="radar"
      width={SIZE}
      height={SIZE}
      aria-label="Top-down map of the 3 by 3 grid"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const cell = (fraction: number) => {
          const world = (fraction - 0.5) * (SIZE / SCALE);
          return Math.max(0, Math.min(2, Math.round(world / junctionCentre(0, 2).x) + 1));
        };
        onSelect(cell((event.clientY - box.top) / box.height) * 3 + cell((event.clientX - box.left) / box.width));
      }}
    />
  );
}
