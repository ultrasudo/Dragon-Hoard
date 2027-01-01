import { Vector3, type BufferGeometry } from "three";

type Pixels = Pick<ImageData, "data" | "width" | "height">;

// Sample the thumbnail's red channel with the same vertical orientation as
// Three's UVs. Linear filtering keeps small textures from forming steps.
function sample({ data, width, height }: Pixels, u: number, v: number) {
  const x = Math.max(0, Math.min(width - 1, u * width - 0.5));
  const y = Math.max(0, Math.min(height - 1, (1 - v) * height - 0.5));
  const left = Math.floor(x);
  const top = Math.floor(y);
  const right = Math.min(left + 1, width - 1);
  function row(index: number) {
    const a = data[(index * width + left) * 4];
    const b = data[(index * width + right) * 4];
    return a + (b - a) * (x - left);
  }
  const a = row(top);
  return a + (row(Math.min(top + 1, height - 1)) - a) * (y - top);
}

// UV islands can have different samples at the same physical point. Keep the
// vertices together even for non-tileable textures and at the sphere's poles.
function seams(geometry: BufferGeometry) {
  const positions = geometry.getAttribute("position");
  const first = new Map<string, number>();
  const groups = new Map<number, number[]>();
  const point = new Vector3();
  for (let i = 0; i < positions.count; i++) {
    point.fromBufferAttribute(positions, i).multiplyScalar(1e5).round();
    const key = point.x + "/" + point.y + "/" + point.z;
    const index = first.get(key);
    if (index === undefined) first.set(key, i);
    else {
      if (!groups.has(index)) groups.set(index, [index]);
      groups.get(index)!.push(i);
    }
  }
  return [...groups.values()];
}

// Sample once per shape. Each adjustment starts from the rest mesh and updates
// its normals so the studio lights follow the relief even without a normal map.
export function prepareDisplacement(geometry: BufferGeometry, pixels: Pixels) {
  const { position, normal, uv } = geometry.attributes;
  const base = position.array.slice();
  const normals = normal.array.slice();
  const offsets = new Float32Array(position.count);
  for (let i = 0; i < offsets.length; i++) {
    const value = sample(pixels, uv.getX(i), uv.getY(i));
    // Middle gray is neutral. Limit travel to less than the cube bevel radius.
    offsets[i] = ((value - 128) / 128) * 0.06;
  }
  const axis = new Vector3();
  const temp = new Vector3();
  const smooth: number[][] = [];
  for (const group of seams(geometry)) {
    axis.fromBufferAttribute(normal, group[0]);
    // Pin the sharp cylinder rims where wall and cap normals disagree.
    const sharp = group.some(
      (i) => temp.fromBufferAttribute(normal, i).dot(axis) < 0.99,
    );
    const offset = sharp
      ? 0
      : group.reduce((sum, i) => sum + offsets[i], 0) / group.length;
    for (const i of group) offsets[i] = offset;
    if (!sharp) smooth.push(group);
  }
  return (strength: number) => {
    if (!strength) {
      position.array.set(base);
      normal.array.set(normals);
      position.needsUpdate = normal.needsUpdate = true;
      geometry.computeBoundingSphere();
      return;
    }
    for (let i = 0; i < offsets.length; i++) {
      const distance = offsets[i] * strength;
      const p = i * 3;
      position.setXYZ(
        i,
        base[p] + normals[p] * distance,
        base[p + 1] + normals[p + 1] * distance,
        base[p + 2] + normals[p + 2] * distance,
      );
    }
    position.needsUpdate = true;
    geometry.computeBoundingSphere();
    geometry.computeVertexNormals();
    for (const group of smooth) {
      axis.set(0, 0, 0);
      for (const i of group) axis.add(temp.fromBufferAttribute(normal, i));
      axis.normalize();
      for (const i of group) normal.setXYZ(i, axis.x, axis.y, axis.z);
    }
  };
}
