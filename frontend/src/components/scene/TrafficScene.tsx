import { Canvas } from "@react-three/fiber";
import { useMemo } from "react";
import type { Network } from "../../types/simulation";
import { buildGeometry } from "../../utils/coordinates";
import CameraRig, { type View } from "./CameraRig";
import Cityscape from "./Cityscape";
import Gantries from "./Gantries";
import Roads from "./Roads";
import Sky, { HORIZON } from "./Sky";
import SpillbackOverlay from "./SpillbackOverlay";
import Stats from "./Stats";
import Vehicles from "./Vehicles";

export default function TrafficScene({ network, view }: { network: Network; view: View }) {
  const lanes = useMemo(() => buildGeometry(network), [network]);

  return (
    <Canvas dpr={[1, 1.5]} camera={{ fov: 52, near: 1, far: 2500 }}>
      <fog attach="fog" args={[HORIZON, 160, 620]} />
      <hemisphereLight args={["#b9a6ff", "#8a5a48", 1.7]} />
      <directionalLight color="#c4d2ff" position={[-180, 260, 120]} intensity={1.3} />
      <Sky />
      <Roads />
      <Cityscape />
      <Gantries focus={view.junction} side={view.side} />
      <SpillbackOverlay network={network} lanes={lanes} />
      <Vehicles lanes={lanes} />
      <CameraRig view={view} />
      <Stats />
    </Canvas>
  );
}
