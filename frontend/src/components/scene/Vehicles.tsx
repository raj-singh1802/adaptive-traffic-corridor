import { useFrame } from "@react-three/fiber";
import { useLayoutEffect, useMemo, useRef } from "react";
import { Color, Group, InstancedMesh, Mesh, MeshBasicMaterial, Object3D, PointLight } from "three";
import { frames } from "../../store/simStore";
import type { Snapshot } from "../../types/simulation";
import type { LaneGeometry } from "../../utils/coordinates";
import { LENGTH, layout, type Model, type Placed } from "../../utils/layout";
import { departurePose, vehiclePose, type Pose } from "../../utils/motion";
import { PAINT, buildModels } from "./vehicleModels";

const CAPACITY: Record<Model, number> = { sedan: 1200, hatch: 1200, auto: 600, bus: 250, ambulance: 8 };
const MODELS = Object.keys(CAPACITY) as Model[];
const AMBULANCES = [0, 1, 2, 3];

interface State {
  snapshot: Snapshot | null;
  previous: Map<number, Placed>;
  current: Map<number, Placed>;
  departing: { placed: Placed; since: number }[];
}

const empty = (): State => ({ snapshot: null, previous: new Map(), current: new Map(), departing: [] });

/** Recomputes drawn positions when a new tick arrives. */
function advance(state: State, snapshot: Snapshot, lanes: Map<string, LaneGeometry>, now: number): State {
  const old = state.snapshot;
  const same = old && old.run_id === snapshot.run_id && old.world === snapshot.world && snapshot.tick >= old.tick;
  if (!same) {
    return { snapshot, previous: new Map(), current: layout(snapshot.vehicles, new Map(), lanes), departing: [] };
  }
  if (snapshot.tick === old.tick) {
    return { ...state, snapshot, current: layout(snapshot.vehicles, state.previous, lanes) };
  }
  const current = layout(snapshot.vehicles, state.current, lanes);
  const departing = state.departing.filter((d) => now - d.since < 6000);
  for (const [id, placed] of state.current) {
    const lane = lanes.get(placed.vehicle.lane)!;
    if (!current.has(id) && placed.vehicle.next === null && placed.s > lane.length - 25) {
      departing.push({ placed, since: now });
    }
  }
  return { snapshot, previous: state.current, current, departing };
}

/** Each model part is one instanced mesh, so the draw calls do not grow with traffic. */
export default function Vehicles({ lanes }: { lanes: Map<string, LaneGeometry> }) {
  const models = useMemo(buildModels, []);
  const meshes = useRef<Record<string, InstancedMesh | null>>({});
  const beacons = useRef<(Group | null)[]>([]);
  const state = useRef<State>(empty());
  const tools = useMemo(() => ({ object: new Object3D(), color: new Color() }), []);

  useLayoutEffect(() => {
    for (const model of MODELS) {
      models[model].forEach((part, p) => {
        const mesh = meshes.current[`${model}${p}`]!;
        // colour buffers must exist before the first frame is compiled
        if (part.tint !== "none") {
          for (let i = 0; i < CAPACITY[model]; i++) mesh.setColorAt(i, tools.color.set("#ffffff"));
        }
        mesh.count = 0;
      });
    }
  }, [models, tools]);

  useFrame(({ clock }) => {
    const { current: snapshot, previous: earlier, receivedAt, intervalMs } = frames;
    if (!snapshot) return;
    const now = performance.now();
    if (state.current.snapshot !== snapshot) state.current = advance(state.current, snapshot, lanes, now);
    const { current, previous, departing } = state.current;
    const alpha = earlier ? Math.min(1, (now - receivedAt) / intervalMs) : 1;

    const counts: Record<Model, number> = { sedan: 0, hatch: 0, auto: 0, bus: 0, ambulance: 0 };
    let emergencies = 0;

    const draw = (placed: Placed, pose: Pose, braking: boolean) => {
      const { model, vehicle } = placed;
      const index = counts[model];
      if (index >= CAPACITY[model]) return;
      counts[model]++;
      const half = LENGTH[model] / 2;
      tools.object.position.set(pose.x - Math.cos(pose.angle) * half, 0, pose.z + Math.sin(pose.angle) * half);
      tools.object.rotation.set(0, pose.angle, 0);
      tools.object.updateMatrix();
      models[model].forEach((part, p) => {
        const mesh = meshes.current[`${model}${p}`]!;
        mesh.setMatrixAt(index, tools.object.matrix);
        if (part.tint === "paint") {
          mesh.setColorAt(index, tools.color.set(PAINT[model][Math.abs(vehicle.id) % PAINT[model].length]));
        } else if (part.tint === "brake") {
          mesh.setColorAt(index, tools.color.set(braking ? "#ff1d12" : "#6d1410"));
        }
      });
      if (model === "ambulance" && emergencies < AMBULANCES.length) {
        const beacon = beacons.current[emergencies++]!;
        beacon.position.copy(tools.object.position);
        beacon.rotation.copy(tools.object.rotation);
      }
    };

    for (const [id, placed] of current) {
      draw(placed, vehiclePose(previous.get(id), placed, alpha, lanes), placed.vehicle.state === "queued");
    }
    for (const { placed, since } of departing) {
      const travelled = ((now - since) / intervalMs) * 20;
      if (travelled < 200) draw(placed, departurePose(placed, travelled, lanes), false);
    }

    for (const model of MODELS) {
      models[model].forEach((_, p) => {
        const mesh = meshes.current[`${model}${p}`]!;
        mesh.count = counts[model];
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      });
    }

    const flash = Math.floor(clock.elapsedTime * 5) % 2;
    beacons.current.forEach((group, i) => {
      if (!group) return;
      const active = i < emergencies;
      const [left, right, light] = group.children as [Mesh, Mesh, PointLight];
      left.visible = right.visible = active;
      (left.material as MeshBasicMaterial).color.set(flash ? "#ff2020" : "#3a0a0a");
      (right.material as MeshBasicMaterial).color.set(flash ? "#0a1040" : "#2f6bff");
      // lights stay in the scene and are dimmed, so shaders are not rebuilt
      light.intensity = active ? 500 : 0;
      light.color.set(flash ? "#ff2020" : "#2f6bff");
    });
  });

  return (
    <group>
      {MODELS.map((model) =>
        models[model].map((part, p) => (
          <instancedMesh
            key={`${model}${p}`}
            ref={(mesh) => void (meshes.current[`${model}${p}`] = mesh)}
            args={[part.geometry, part.material, CAPACITY[model]]}
            frustumCulled={false}
          />
        )),
      )}
      {AMBULANCES.map((i) => (
        <group key={i} ref={(group) => void (beacons.current[i] = group)}>
          {[0.8, -0.8].map((z) => (
            <mesh key={z} position={[0.4, 4, z]} visible={false}>
              <boxGeometry args={[0.9, 0.7, 1.2]} />
              <meshBasicMaterial toneMapped={false} />
            </mesh>
          ))}
          <pointLight position={[0, 6, 0]} intensity={0} distance={45} decay={1.6} />
        </group>
      ))}
    </group>
  );
}
