import {
  CylinderGeometry,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { PreviewModel } from "./layout";

// These UV-mapped shapes fit the same camera. Angle the box and cylinder
// so both flat faces and curved edges are visible before the first drag.
export function previewGeometry(model: PreviewModel) {
  switch (model) {
    case "Sphere":
      return new SphereGeometry(1, 96, 64);
    case "Cube":
      return new RoundedBoxGeometry(1.25, 1.25, 1.25, 5, 0.07)
        .rotateY(-0.55)
        .rotateX(0.35);
    case "Cylinder":
      return new CylinderGeometry(0.79, 0.79, 1.4, 96).rotateX(0.32);
    case "Torus":
      return new TorusGeometry(0.7, 0.31, 48, 96).rotateX(0.48);
    case "Plane":
      return new PlaneGeometry(2, 2);
  }
}
