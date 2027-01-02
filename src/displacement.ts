import { Vector3, type BufferGeometry } from "three";

type Pixels = Pick<ImageData, "data" | "width" | "height">;

// A vertex represents the area between neighboring samples. Estimate that
// spacing separately along U and V so narrow maps and cylinder caps work too.
function sampleRadii(
  { index, attributes: { uv } }: BufferGeometry,
  { width, height }: Pixels,
) {
  const x = new Float32Array(uv.count).fill(1);
  const y = new Float32Array(uv.count).fill(1);
  if (index) {
    for (let i = 0; i < index.count; i++) {
      const a = index.getX(i);
      const b = index.getX(i % 3 === 2 ? i - 2 : i + 1);
      const dx = Math.abs(uv.getX(b) - uv.getX(a)) * width;
      const dy = Math.abs(uv.getY(b) - uv.getY(a)) * height;
      x[a] = Math.max(x[a], dx);
      x[b] = Math.max(x[b], dx);
      y[a] = Math.max(y[a], dy);
      y[b] = Math.max(y[b], dy);
    }
  }
  return { x, y };
}

// A tent filter reduces to bilinear sampling at radius 1. Wider footprints
// average sub-grid detail before it can alias into false slopes and shadows.
function sample(
  { data, width, height }: Pixels,
  u: number,
  v: number,
  rx: number,
  ry: number,
) {
  const x = Math.min(1, Math.max(0, u)) * width - 0.5;
  const y = Math.min(1, Math.max(0, 1 - v)) * height - 0.5;
  const left = Math.max(0, Math.ceil(x - rx));
  const top = Math.max(0, Math.ceil(y - ry));
  const right = Math.min(width - 1, Math.floor(x + rx));
  const bottom = Math.min(height - 1, Math.floor(y + ry));
  let total = 0;
  let weight = 0;
  for (let row = top; row <= bottom; row++) {
    const wy = ry - Math.abs(row - y);
    for (let col = left; col <= right; col++) {
      const w = wy * (rx - Math.abs(col - x));
      total += w * data[(row * width + col) * 4];
      weight += w;
    }
  }
  return total / weight;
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
  const radius = sampleRadii(geometry, pixels);
  for (let i = 0; i < offsets.length; i++) {
    const value = sample(
      pixels,
      uv.getX(i),
      uv.getY(i),
      radius.x[i],
      radius.y[i],
    );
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
