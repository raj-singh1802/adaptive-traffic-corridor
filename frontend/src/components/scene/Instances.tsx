import { useLayoutEffect, useRef } from "react";
import { BoxGeometry, Color, InstancedMesh, Object3D, PlaneGeometry, type BufferGeometry, type Material } from "three";

export interface Item {
  x: number;
  y: number;
  z: number;
  /** rotation about y */
  r?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  color?: string;
}

export const UNIT_BOX = new BoxGeometry(1, 1, 1);
/** A 1 x 1 plane lying flat on the ground. */
export const UNIT_FLAT = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

/** Many copies of one shape in a single draw call, placed once. */
export default function Instances({ items, geometry, material }: { items: Item[]; geometry: BufferGeometry; material: Material }) {
  const mesh = useRef<InstancedMesh>(null);

  useLayoutEffect(() => {
    const object = new Object3D();
    const color = new Color();
    items.forEach((item, i) => {
      object.position.set(item.x, item.y, item.z);
      object.rotation.set(0, item.r ?? 0, 0);
      object.scale.set(item.sx ?? 1, item.sy ?? 1, item.sz ?? 1);
      object.updateMatrix();
      mesh.current!.setMatrixAt(i, object.matrix);
      if (item.color) mesh.current!.setColorAt(i, color.set(item.color));
    });
    mesh.current!.instanceMatrix.needsUpdate = true;
    if (mesh.current!.instanceColor) mesh.current!.instanceColor.needsUpdate = true;
  }, [items]);

  return <instancedMesh ref={mesh} args={[geometry, material, items.length]} frustumCulled={false} />;
}
