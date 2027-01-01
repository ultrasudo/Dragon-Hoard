import assert from "node:assert/strict";
import { test } from "node:test";
import { PerspectiveCamera, Vector3 } from "three";
import { previewModels, parseLayout } from "../src/layout";
import { previewGeometry } from "../src/previewGeometry";

test("the model preference is validated and older layouts keep the sphere", () => {
  assert.equal(parseLayout({ view: "list" }).previewModel, "Sphere");
  assert.equal(parseLayout({ previewModel: "unknown" }).previewModel, "Sphere");
  for (const previewModel of previewModels)
    assert.equal(parseLayout({ previewModel }).previewModel, previewModel);
});

test("each live preview has texture coordinates and fits in the initial view", () => {
  const camera = new PerspectiveCamera(40, 1, 0.1, 20);
  camera.position.z = 3.25;
  camera.updateMatrixWorld();
  const point = new Vector3();
  for (const name of previewModels) {
    const geometry = previewGeometry(name);
    const pos = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    assert.equal(uv.count, pos.count);
    let extent = 0;
    for (let i = 0; i < pos.count; i++) {
      point.fromBufferAttribute(pos, i).project(camera);
      extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y));
      assert.ok(
        Number.isFinite(uv.getX(i)) && Number.isFinite(uv.getY(i)),
        name,
      );
    }
    assert.ok(extent > 0.72 && extent < 0.98, name + " extent " + extent);
    geometry.dispose();
  }
});
