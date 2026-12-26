import { OrbitControls } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, type ComponentRef } from "react";
import { Vector3 } from "three";
import type { Side } from "../../types/simulation";
import { HEADING, JUNCTION_HALF, junctionCentre, offsetPoint } from "../../utils/coordinates";

export interface View {
  /** 0..8 for J1..J9 */
  junction: number;
  /** side the watched traffic arrives from */
  side: Side;
  /** bumped to fly back after the user has dragged the camera */
  nonce: number;
}

/** Third-person view behind the traffic waiting at a junction, with a smooth flight between views. */
export default function CameraRig({ view }: { view: View }) {
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);
  const camera = useThree((s) => s.camera);
  const goal = useRef({ position: new Vector3(), target: new Vector3(), flying: true, first: true });

  useEffect(() => {
    const centre = junctionCentre(Math.floor(view.junction / 3), view.junction % 3);
    const heading = HEADING[view.side];
    const eye = offsetPoint(centre, heading, -JUNCTION_HALF - 38, 6);
    const look = offsetPoint(centre, heading, 8, 4);
    const g = goal.current;
    g.position.set(eye.x, 13, eye.z);
    g.target.set(look.x, 4.5, look.z);
    g.flying = true;
  }, [view]);

  useFrame((_, delta) => {
    const g = goal.current;
    const orbit = controls.current;
    if (!g.flying || !orbit) return;
    const t = g.first ? 1 : 1 - Math.exp(-3 * delta);
    const remaining = camera.position.distanceTo(g.position);
    // climb while travelling so the flight clears the buildings
    const lift = g.first ? 0 : Math.min(90, remaining * 0.35);
    camera.position.lerp(new Vector3(g.position.x, g.position.y + lift, g.position.z), t);
    orbit.target.lerp(g.target, t);
    orbit.update();
    g.first = false;
    if (remaining < 0.3) g.flying = false;
  });

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enablePan={false}
      maxPolarAngle={Math.PI / 2.12}
      minDistance={25}
      maxDistance={260}
      onStart={() => (goal.current.flying = false)}
    />
  );
}
