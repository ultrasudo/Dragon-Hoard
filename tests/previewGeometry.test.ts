import assert from "node:assert/strict";
import { test } from "node:test";
import { PerspectiveCamera, PlaneGeometry, Vector3 } from "three";
import { prepareDisplacement } from "../src/displacement";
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

test("displacement samples the red channel in UV order and scales from the original mesh", () => {
  const plane = new PlaneGeometry(2, 2, 2, 2);
  const { position, normal } = plane.attributes;
  const original = position.array.slice();
  const normals = normal.array.slice();
  const adjust = prepareDisplacement(plane, {
    width: 2,
    height: 2,
    data: new Uint8ClampedArray([
      0, 255, 255, 255, 128, 0, 0, 255, 128, 255, 255, 255, 255, 0, 0, 255,
    ]),
  });
  adjust(1);
  assert.ok(position.getZ(0) < 0);
  assert.equal(position.getZ(2), 0);
  assert.equal(position.getZ(6), 0);
  assert.ok(position.getZ(8) > 0);
  assert.equal(position.getZ(1), position.getZ(0) / 2);
  assert.notDeepEqual(normal.array, normals);
  const full = position.array.slice();
  adjust(0.5);
  assert.equal(position.getZ(8), full[26] / 2);
  adjust(1);
  assert.deepEqual(position.array, full);
  adjust(0);
  assert.deepEqual(position.array, original);
  assert.deepEqual(normal.array, normals);
  plane.dispose();
});

test("all five displaced shapes stay in frame and UV seams remain closed", () => {
  const camera = new PerspectiveCamera(40, 1, 0.1, 20);
  camera.position.z = 3.25;
  camera.updateMatrixWorld();
  const point = new Vector3();
  for (const model of previewModels) {
    const shape = previewGeometry(model, true);
    const { position, normal } = shape.attributes;
    const original = position.array.slice();
    const adjust = prepareDisplacement(shape, {
      width: 2,
      height: 2,
      data: new Uint8ClampedArray([
        0, 0, 0, 255, 180, 0, 0, 255, 255, 0, 0, 255, 90, 0, 0, 255,
      ]),
    });
    adjust(1);
    let moved = 0;
    const seams = new Map<string, number>();
    for (let i = 0; i < position.count; i++) {
      point.fromArray(original, 3 * i);
      const key = point.multiplyScalar(1e5).round().toArray().join(",");
      const other = seams.get(key);
      if (other !== undefined) {
        assert.ok(
          point
            .fromBufferAttribute(position, i)
            .distanceTo(new Vector3().fromBufferAttribute(position, other)) <
            0.00001,
          model,
        );
      } else seams.set(key, i);
      assert.ok(
        Math.abs(point.fromBufferAttribute(normal, i).length() - 1) < 0.001,
        model,
      );
      point.fromBufferAttribute(position, i);
      if (
        point.x !== original[i * 3] ||
        point.y !== original[i * 3 + 1] ||
        point.z !== original[i * 3 + 2]
      )
        moved++;
      point.project(camera);
      assert.ok(Math.max(Math.abs(point.x), Math.abs(point.y)) < 1, model);
    }
    assert.ok(moved > 10000, model);
    shape.dispose();
  }
});
