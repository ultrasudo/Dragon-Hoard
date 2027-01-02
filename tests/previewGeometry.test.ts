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

test("the material sphere distributes the square map evenly without pinching or inverted triangles", () => {
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3();
  for (const detailed of [false, true]) {
    const shape = previewGeometry("Sphere", detailed);
    const { position, normal, uv } = shape.attributes;
    const indices = shape.index!;
    const average = (4 * Math.PI) / (indices.count / 3);
    let coverage = 0;
    for (let i = 0; i < position.count; i++) {
      a.fromBufferAttribute(position, i);
      assert.ok(Math.abs(a.length() - 1) < 1e-6);
      assert.ok(a.distanceTo(b.fromBufferAttribute(normal, i)) < 1e-6);
    }
    for (let i = 0; i < indices.count; i += 3) {
      const j = indices.getX(i),
        k = indices.getX(i + 1),
        l = indices.getX(i + 2);
      a.fromBufferAttribute(position, j);
      b.fromBufferAttribute(position, k).sub(a);
      c.fromBufferAttribute(position, l).sub(a);
      b.cross(c);
      assert.ok(b.dot(a) > 0, "outward winding");
      const area = b.length() / 2;
      assert.ok(
        area > average / 2 && area < 2 * average,
        "even spacing at the poles",
      );
      const mapped =
        ((uv.getX(k) - uv.getX(j)) * (uv.getY(l) - uv.getY(j)) -
          (uv.getY(k) - uv.getY(j)) * (uv.getX(l) - uv.getX(j))) /
        2;
      assert.ok(
        mapped > 0 && mapped < 2 / (indices.count / 3),
        "no flipped or stretched UVs",
      );
      coverage += mapped;
    }
    assert.ok(Math.abs(coverage - 1) < 1e-6, "uses the whole map once");
    shape.dispose();
  }
});

test("a sharp displacement step keeps relief without turning the sphere normals sideways", () => {
  const shape = previewGeometry("Sphere", true);
  const { position, normal } = shape.attributes;
  const original = position.array.slice();
  const width = 256;
  const data = new Uint8ClampedArray(width * 4).fill(255, (width / 2) * 4);
  const adjust = prepareDisplacement(shape, { width, height: 1, data });
  const point = new Vector3();
  const direction = new Vector3();
  for (const strength of [0.5, 1]) {
    adjust(strength);
    let inner = 1;
    let outer = 1;
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i);
      inner = Math.min(inner, point.length());
      outer = Math.max(outer, point.length());
      direction.fromBufferAttribute(normal, i);
      assert.ok(point.normalize().dot(direction) > 0.25, "near-tangent normal");
    }
    assert.ok(inner < 1 - strength * 0.05);
    assert.ok(outer > 1 + strength * 0.05);
  }
  adjust(0);
  assert.deepEqual(position.array, original);
  shape.dispose();
});

test("sub-grid stripes do not alias into dark ridges at full displacement", () => {
  const shape = previewGeometry("Plane", true);
  // Alternating fine detail averages to neutral gray in the left half.
  // The large raised area on the right should still move by its full height.
  const width = 420;
  const data = new Uint8ClampedArray(width * 4);
  for (let x = 0; x < width; x++)
    data[4 * x] = x < width / 2 ? (x % 2 ? 255 : 1) : 255;
  prepareDisplacement(shape, { width, height: 1, data })(1);
  const { position, normal, uv } = shape.attributes;
  for (let i = 0; i < position.count; i++) {
    const u = uv.getX(i);
    if (u > 0.02 && u < 0.47) {
      assert.ok(Math.abs(position.getZ(i)) < 0.01, "false relief");
      assert.ok(normal.getZ(i) > 0.9, "false shadow");
    }
    if (u > 0.53) assert.ok(position.getZ(i) > 0.059, "broad relief preserved");
  }
  shape.dispose();
});
