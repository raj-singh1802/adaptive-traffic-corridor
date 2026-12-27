import { useState } from "react";
import { useSignals } from "../../store/simStore";
import type { Phase } from "../../types/simulation";

const PHASES: Record<Phase, string> = {
  EW_TL: "East-West straight/left",
  EW_R: "East-West right turn",
  NS_TL: "North-South straight/left",
  NS_R: "North-South right turn",
};

/** Why the light that is showing was kept. */
const HOLDING: Record<string, string> = {
  MIN_GREEN: "Holding: every green lasts at least 10 s",
  MAX_PRESSURE: "Decided by pressure",
  MAX_GREEN: "The last green reached its 60 s limit",
  STARVATION: "A phase had waited more than 120 s",
  EMERGENCY: "Cleared for an ambulance",
  NO_DEMAND: "No vehicle is able to move",
  SCHEDULE: "Fixed timer: follows the clock, not the traffic",
};

/** Why the light changed, for one entry in the log. */
const BECAUSE: Record<string, string> = {
  MAX_PRESSURE: "highest pressure",
  MAX_GREEN: "60 s limit reached",
  STARVATION: "waited too long",
  EMERGENCY: "ambulance",
};

export default function DecisionPanel({ junction }: { junction: number }) {
  const [open, setOpen] = useState(true);
  const name = `J${junction + 1}`;
  const state = useSignals()?.find((j) => j.id === name);
  if (!state) return null;

  const most = Math.max(...state.phases.map((p) => p.queue), 1);
  const colour = state.signal === "GREEN" ? "green" : state.signal === "YELLOW" ? "yellow" : "red";

  return (
    <div className="decision">
      <button className="decision-title" onClick={() => setOpen(!open)} aria-expanded={open}>
        <b>{name}: why this light?</b>
        <span>{open ? "hide" : "show"}</span>
      </button>
      {open && (
        <>
          <p>
            <i className={`dot ${colour}`} />
            {PHASES[state.phase]} · {state.signal === "ALL_RED" ? "all red" : state.signal.toLowerCase()} {state.elapsed_s} s
          </p>
          <p className="muted">{HOLDING[state.reason] ?? state.reason}</p>

          <table>
            <thead>
              <tr>
                <th>Phase</th>
                <th>Waiting cars</th>
                <th>Pressure</th>
              </tr>
            </thead>
            <tbody>
              {state.phases.map((row) => (
                <tr key={row.phase} className={row.phase === state.phase ? "current" : ""}>
                  <td>{PHASES[row.phase]}</td>
                  <td>
                    <div className="queue">
                      <i style={{ width: `${(row.queue / most) * 100}%` }} />
                      <span>{row.queue}</span>
                    </div>
                  </td>
                  <td>{row.held ? "road ahead full" : (row.pressure ?? "-")}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {state.log.length > 0 && (
            <>
              <p className="muted">
                Pressure = (cars waiting − cars expected ahead) ÷ 2. A green usually stays until its own queue clears or
                a time limit is reached. Pressure then picks who goes next. Log times are in seconds.
              </p>
              <ul>
                {state.log.map((entry) => (
                  <li key={entry.tick}>
                    <time>{entry.tick}</time>
                    {PHASES[entry.to_phase]}
                    <em>
                      {BECAUSE[entry.reason] ?? entry.reason} ·{" "}
                      {entry.phases.find((p) => p.phase === entry.to_phase)!.queue} waiting
                    </em>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
