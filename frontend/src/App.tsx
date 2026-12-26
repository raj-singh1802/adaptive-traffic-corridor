import { useEffect, useState } from "react";
import { fetchNetwork } from "./api";
import DecisionPanel from "./components/hud/DecisionPanel";
import Panel from "./components/hud/Panel";
import type { View } from "./components/scene/CameraRig";
import TrafficScene from "./components/scene/TrafficScene";
import { useTrafficSocket } from "./hooks/useTrafficSocket";
import type { Network, Side, WorldName } from "./types/simulation";

export default function App() {
  const [network, setNetwork] = useState<Network | null>(null);
  const [world, setWorld] = useState<WorldName>("adaptive");
  const [view, setView] = useState<View>({ junction: 4, side: "W", nonce: 0 });
  const connected = useTrafficSocket(world);

  // Retry until the API is up.
  useEffect(() => {
    if (network) return;
    let timer: number | undefined;
    const load = () => {
      fetchNetwork().then(setNetwork).catch(() => (timer = window.setTimeout(load, 2000)));
    };
    load();
    return () => window.clearTimeout(timer);
  }, [network]);

  const look = (junction: number, side: Side) => setView((v) => ({ junction, side, nonce: v.nonce + 1 }));

  return (
    <div className="layout">
      <main>
        {network && <TrafficScene network={network} view={view} />}
        <DecisionPanel junction={view.junction} />
      </main>
      <Panel network={network} view={view} onView={look} world={world} onWorld={setWorld} connected={connected} />
    </div>
  );
}
