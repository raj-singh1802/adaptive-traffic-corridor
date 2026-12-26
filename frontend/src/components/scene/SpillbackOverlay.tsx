import { useFrame } from "@react-three/fiber";
import { useMemo } from "react";
import { AdditiveBlending, MeshBasicMaterial } from "three";
import { useSnapshot } from "../../store/simStore";
import type { Network } from "../../types/simulation";
import {
  HEADING,
  JUNCTION_HALF,
  MEDIAN_HALF,
  ROAD_HALF,
  angleOf,
  junctionCentre,
  offsetPoint,
  type LaneGeometry,
} from "../../utils/coordinates";
import Instances, { UNIT_BOX, type Item } from "./Instances";

const SIDE_OF_DIRECTION = { EB: "W", WB: "E", NB: "S", SB: "N" } as const;

/** Glowing strips along the kerb and crossing of a full lane, and a barricade where blocked. */
export default function SpillbackOverlay({ network, lanes }: { network: Network; lanes: Map<string, LaneGeometry> }) {
  const snapshot = useSnapshot();
  const materials = useMemo(
    () => ({
      strip: new MeshBasicMaterial({ color: "#ff4a1f", transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
      post: new MeshBasicMaterial({ toneMapped: false }),
    }),
    [],
  );

  const strips = useMemo(() => {
    const list: Item[] = [];
    for (const state of snapshot?.lanes ?? []) {
      const lane = lanes.get(state.id);
      if (!state.blocked || !lane) continue;
      const r = angleOf(lane.heading.x, lane.heading.z);
      const edge = lane.kind === "R" ? MEDIAN_HALF + 0.5 : ROAD_HALF - 0.8;
      const length = Math.min(90, lane.length);
      list.push({ ...offsetPoint(lane.centre, lane.heading, -JUNCTION_HALF - length / 2, edge), y: 0.8, r, sx: length, sy: 0.5, sz: 1.2 });
      list.push({
        ...offsetPoint(lane.centre, lane.heading, -JUNCTION_HALF + 0.4, lane.kind === "R" ? 3.25 : 10),
        y: 0.2, r, sx: 1.6, sy: 0.2, sz: lane.kind === "R" ? 4.5 : 9,
      });
    }
    return list;
  }, [snapshot, lanes]);

  const block = snapshot?.events.block;
  const barricade = useMemo(() => {
    const junction = block && network.junctions.find((j) => j.id === block.junction_id);
    if (!block || !junction) return [];
    const heading = HEADING[SIDE_OF_DIRECTION[block.direction]];
    const centre = junctionCentre(junction.row, junction.col);
    const r = angleOf(heading.x, heading.z);
    const list: Item[] = [];
    for (let lateral = MEDIAN_HALF + 0.8, n = 0; lateral < ROAD_HALF; lateral += 1.5, n++) {
      list.push({
        ...offsetPoint(centre, heading, -JUNCTION_HALF + 1.6, lateral),
        y: 1.6, r, sx: 0.6, sy: 1.5, sz: 1.5, color: n % 2 ? "#ffffff" : "#ff2b2b",
      });
    }
    return list;
  }, [block?.junction_id, block?.direction, network]);

  useFrame(({ clock }) => {
    materials.strip.opacity = 0.65 + 0.35 * Math.sin(clock.elapsedTime * 5);
  });

  return (
    <group>
      {strips.length > 0 && <Instances key={strips.length} items={strips} geometry={UNIT_BOX} material={materials.strip} />}
      {barricade.length > 0 && <Instances items={barricade} geometry={UNIT_BOX} material={materials.post} />}
    </group>
  );
}
