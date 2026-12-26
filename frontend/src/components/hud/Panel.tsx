import { useState } from "react";
import { command } from "../../api";
import { useSnapshot } from "../../store/simStore";
import type { Network, Side, Snapshot, WorldName } from "../../types/simulation";
import type { View } from "../scene/CameraRig";
import DelayChart from "./DelayChart";
import GridRadar from "./GridRadar";

const SIDES: { side: Side; label: string }[] = [
  { side: "W", label: "Eastbound" },
  { side: "E", label: "Westbound" },
  { side: "S", label: "Northbound" },
  { side: "N", label: "Southbound" },
];
const DIRECTION = { W: "EB", E: "WB", S: "NB", N: "SB" } as const;
const OPPOSITE = { W: "E", E: "W", N: "S", S: "N" } as const;

function Comparison({ snapshot }: { snapshot: Snapshot | null }) {
  const adaptive = snapshot?.metrics.adaptive.mean_delay_s ?? 0;
  const fixed = snapshot?.metrics.fixed.mean_delay_s ?? 0;
  const change = fixed > 0 ? Math.round(((fixed - adaptive) / fixed) * 100) : 0;
  const most = Math.max(adaptive, fixed, 1);
  return (
    <section>
      <h2>Average delay per vehicle</h2>
      {([["Max-Pressure", adaptive, "good"], ["Fixed timer", fixed, "plain"]] as const).map(([name, value, tone]) => (
        <div className="bar" key={name}>
          <span>{name}</span>
          <div><i className={tone} style={{ width: `${(value / most) * 100}%` }} /></div>
          <b>{value.toFixed(1)} s</b>
        </div>
      ))}
      <p className={(snapshot?.tick ?? 0) < 300 ? "verdict" : change >= 0 ? "verdict good" : "verdict bad"}>
        {(snapshot?.tick ?? 0) < 300
          ? "Warming up: early numbers swing a lot"
          : `Max-Pressure is ${Math.abs(change)}% ${change >= 0 ? "lower" : "higher"} than the fixed timer`}
      </p>
      <DelayChart />
    </section>
  );
}

interface Props {
  network: Network | null;
  view: View;
  onView: (junction: number, side: Side) => void;
  world: WorldName;
  onWorld: (world: WorldName) => void;
  connected: boolean;
}

export default function Panel({ network, view, onView, world, onWorld, connected }: Props) {
  const snapshot = useSnapshot();
  const [error, setError] = useState("");
  const send = (path: string, body?: object) => {
    setError("");
    command(path, body).catch((reason: Error) => setError(reason.message));
  };

  const name = `J${view.junction + 1}`;
  const lineNumber = view.side === "W" || view.side === "E" ? Math.floor(view.junction / 3) + 1 : (view.junction % 3) + 1;
  const rush = snapshot?.events.rush_hour_s_left ?? 0;
  const block = snapshot?.events.block;
  const rushDirection = snapshot?.events.rush_hour_direction ?? "EB";
  const heading = SIDES.find((s) => s.side === view.side)!.label.toLowerCase();

  return (
    <aside className="panel">
      <header>
        <h1>Adaptive Traffic Corridor</h1>
        <span className={connected ? "badge" : "badge bad"}>
          {connected ? `tick ${snapshot?.tick ?? 0} · ${snapshot?.vehicles.length ?? 0} vehicles` : "disconnected"}
        </span>
      </header>

      <div className="row">
        <button className="primary" onClick={() => send(`sim/${snapshot?.running ? "pause" : "start"}`)}>
          {snapshot?.running ? "Pause" : "Start"}
        </button>
        <button onClick={() => send("sim/reset", { seed: 42 })}>Reset</button>
      </div>
      <div className="row">
        {[1, 2, 4].map((speed) => (
          <button
            key={speed}
            className={snapshot?.speed === speed ? "active small" : "small"}
            onClick={() => send("sim/speed", { speed })}
          >
            {speed}x speed
          </button>
        ))}
      </div>
      <div className="row">
        {(["adaptive", "fixed"] as WorldName[]).map((option) => (
          <button key={option} className={world === option ? "active" : ""} onClick={() => onWorld(option)}>
            {option === "adaptive" ? "Max-Pressure" : "Fixed timer"}
          </button>
        ))}
      </div>

      <section>
        <h2>Chaos</h2>
        <button className="chaos" onClick={() => send("chaos/rush-hour", { direction: DIRECTION[view.side], duration_s: 180 })}>
          Rush-hour surge, {heading} {rush > 0 && <em>{rushDirection} · {rush} s</em>}
        </button>
        {rush > 0 && rushDirection !== "EB" && (
          <p className="verdict">The fixed timer has a tuned rush plan for eastbound only.</p>
        )}
        <button className="chaos" onClick={() => send("chaos/block-junction", { junction_id: name, direction: DIRECTION[view.side], duration_s: 120 })}>
          Block {name} {block && <em>{block.junction_id} · {block.s_left} s</em>}
        </button>
        <button className="chaos" onClick={() => send("chaos/ambulance", { entry: `${view.side}${lineNumber}`, exit: `${OPPOSITE[view.side]}${lineNumber}` })}>
          Dispatch ambulance through {name}
        </button>
        {error && <p className="verdict bad">{error}</p>}
      </section>

      <Comparison snapshot={snapshot} />

      {network && (
        <GridRadar network={network} junction={view.junction} side={view.side} onSelect={(j) => onView(j, view.side)} />
      )}

      <section>
        <h2>Camera</h2>
        <div className="junctions">
          {Array.from({ length: 9 }, (_, i) => (
            <button key={i} className={view.junction === i ? "active" : ""} onClick={() => onView(i, view.side)}>
              J{i + 1}
            </button>
          ))}
        </div>
        <div className="row">
          {SIDES.map(({ side, label }) => (
            <button key={side} className={view.side === side ? "active small" : "small"} onClick={() => onView(view.junction, side)}>
              {label}
            </button>
          ))}
        </div>
      </section>

      <footer id="stats">– FPS</footer>
    </aside>
  );
}
