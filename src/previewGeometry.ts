import {
  BoxGeometry,
  CylinderGeometry,
  PlaneGeometry,
  RingGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  type BufferGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PreviewModel } from "./layout";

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
      return detailed
        ? new SphereGeometry(1, 192, 128)
        : new SphereGeometry(1, 96, 64);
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
