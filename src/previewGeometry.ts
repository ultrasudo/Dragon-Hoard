import {
  BoxGeometry,
  CylinderGeometry,
  PlaneGeometry,
  RingGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PreviewModel } from "./layout";

// Equal-area octahedral mapping. The center of the texture faces the camera
// and its corners meet at the back. Even spacing keeps neighboring
// displacement samples from crowding the poles.
function materialSphere(segments: number) {
  const sphere = new PlaneGeometry(2, 2, segments, segments);
  const { position, normal } = sphere.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const u = Math.abs(x);
    const v = Math.abs(y);
    const fold = 1 - u - v;
    const radius = 1 - Math.abs(fold);
    const angle = radius === 0 ? 0 : ((1 + (v - u) / radius) * Math.PI) / 4;
    const scale = radius * Math.sqrt(2 - radius * radius);
    const sx = Math.sign(x) * scale * Math.cos(angle);
    const sy = Math.sign(y) * scale * Math.sin(angle);
    const sz = Math.sign(fold) * (1 - radius * radius);
    position.setXYZ(i, sx, sy, sz);
    normal.setXYZ(i, sx, sy, sz);
  }

  // Align the grid diagonals with the fold in each quadrant so triangles
  // at the edges of the front hemisphere keep their outward winding.
  const index = sphere.index!;
  for (let i = 0; i < index.count; i += 6) {
    const cell = i / 6;
    const left = cell % segments < segments / 2;
    const top = Math.floor(cell / segments) < segments / 2;
    if (left === top) continue;
    // PlaneGeometry's (a,b,d), (b,c,d) becomes (a,b,c), (a,c,d).
    index.setX(i + 2, index.getX(i + 4));
    index.setX(i + 3, index.getX(i));
  }
  return sphere;
}

// RoundedBoxGeometry subdivides the bevels only. Start from a regular grid so
// the centers of the faces have vertices to displace as well.
function detailedCube() {
  const cube = new BoxGeometry(1.25, 1.25, 1.25, 64, 64, 64);
  const { position, normal } = cube.attributes;
  const point = new Vector3();
  const core = new Vector3();
  const radius = 0.07;
  const extent = 1.25 / 2 - radius;
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    core.copy(point).clampScalar(-extent, extent);
    point.sub(core).normalize();
    normal.setXYZ(i, point.x, point.y, point.z);
    point.multiplyScalar(radius).add(core);
    position.setXYZ(i, point.x, point.y, point.z);
  }
  return cube;
}

// The default cylinder caps are triangle fans. Add concentric rings, keeping
// their outer vertices aligned with the side wall and the original cap UVs.
function detailedCylinder() {
  const segments = 160;
  const cap = (sign: number) =>
    new RingGeometry(0, 0.79, segments, 40)
      .rotateY(-Math.PI / 2)
      .rotateZ((-sign * Math.PI) / 2)
      .translate(0, sign * 0.7, 0);
  return mergeGeometries([
    new CylinderGeometry(0.79, 0.79, 1.4, segments, 80, true),
    cap(1),
    cap(-1),
  ]);
}

// These UV-mapped shapes fit the same camera. Angle the box and cylinder
// so both flat faces and curved edges are visible before the first drag.
export function previewGeometry(
  model: PreviewModel,
  detailed = false,
): BufferGeometry {
  switch (model) {
    case "Sphere":
      return materialSphere(detailed ? 160 : 80);
    case "Cube":
      return (
        detailed
          ? detailedCube()
          : new RoundedBoxGeometry(1.25, 1.25, 1.25, 5, 0.07)
      )
        .rotateY(-0.55)
        .rotateX(0.35);
    case "Cylinder":
      return (
        detailed
          ? detailedCylinder()
          : new CylinderGeometry(0.79, 0.79, 1.4, 96)
      ).rotateX(0.32);
    case "Torus":
      return (
        detailed
          ? new TorusGeometry(0.7, 0.31, 96, 192)
          : new TorusGeometry(0.7, 0.31, 48, 96)
      ).rotateX(0.48);
    case "Plane":
      return detailed
        ? new PlaneGeometry(2, 2, 160, 160)
        : new PlaneGeometry(2, 2);
  }
}
