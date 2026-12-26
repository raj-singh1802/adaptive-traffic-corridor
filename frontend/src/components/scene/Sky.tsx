import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BackSide, Color, Mesh, ShaderMaterial } from "three";

export const HORIZON = "#4a3566";

/** Dusk gradient dome that follows the camera, matching the fog at the horizon. */
export default function Sky() {
  const dome = useRef<Mesh>(null);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        side: BackSide,
        depthWrite: false,
        fog: false,
        uniforms: { low: { value: new Color(HORIZON) }, high: { value: new Color("#141631") } },
        vertexShader: `
          varying float height;
          void main() {
            height = normalize(position).y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 low;
          uniform vec3 high;
          varying float height;
          void main() {
            gl_FragColor = vec4(mix(low, high, smoothstep(0.0, 0.45, height)), 1.0);
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );

  useFrame(({ camera }) => dome.current!.position.copy(camera.position));

  return (
    <mesh ref={dome} material={material} renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1500, 24, 12]} />
    </mesh>
  );
}
