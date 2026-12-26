import { useFrame } from "@react-three/fiber";
import { useRef } from "react";

/** Writes frame rate and draw calls straight into the page once a second. */
export default function Stats() {
  const sample = useRef({ frames: 0, since: performance.now() });

  useFrame(({ gl }) => {
    const s = sample.current;
    s.frames++;
    const now = performance.now();
    if (now - s.since < 1000) return;
    const element = document.getElementById("stats");
    if (element) {
      const fps = Math.round((s.frames * 1000) / (now - s.since));
      element.textContent = `${fps} FPS · ${gl.info.render.calls} draw calls`;
    }
    s.frames = 0;
    s.since = now;
  });

  return null;
}
