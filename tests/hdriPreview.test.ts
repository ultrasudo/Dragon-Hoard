import assert from "node:assert/strict";
import { test } from "node:test";
import { hdriImage } from "../src/hdriImage";
import { hdriCandidate } from "../src/hdri";
import { hdriPreviewLimit } from "../src/limits";

function radiance(width: number, height: number, pixels: number[] = []) {
  return new File(
    [
      "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y " +
        height +
        " +X " +
        width +
        "\n",
      new Uint8Array(pixels),
    ],
    "Forest.HDR",
  );
}

test("Radiance samples retain orientation and compress highlights into display range", async () => {
  const file = radiance(
    2,
    2,
    [255, 0, 0, 128, 255, 0, 0, 130, 0, 0, 255, 128, 0, 0, 0, 0],
  );
  const { rgba, width, height } = await hdriImage(file.name, file);
  assert.deepEqual([width, height], [2, 2]);
  assert.ok(180 < rgba[0] && rgba[0] < rgba[4] && rgba[4] < 255);
  assert.deepEqual([...rgba.slice(8)], [0, 0, rgba[0], 255, 0, 0, 0, 255]);
});

test("the viewer excludes named material maps and keeps HDRI formats", () => {
  for (const name of ["Sunrise.hdr", "Sunset.EXR", "Env.tif", "Forest.tiff"])
    assert.ok(hdriCandidate(name));
  for (const name of [
    "Studio_Normal.exr",
    "Sky/Roughness_2K.tif",
    "Sunrise.png",
  ])
    assert.ok(!hdriCandidate(name));
});

test("the display copy averages scene light before tone mapping and preserves aspect", async () => {
  const pair = [0, 0, 0, 0, 255, 0, 0, 129];
  const file = radiance(3200, 2, Array(3200).fill(pair).flat());
  const { width, height, size, rgba } = await hdriImage(file.name, file);
  assert.deepEqual(size, { width: 3200, height: 2 });
  assert.deepEqual([width, height], [1600, 1]);
  assert.deepEqual([...rgba.slice(0, 4)], [188, 0, 0, 255]);
});

test("HDRI previews reject oversized headers before reading pixels, invalid files and truncated data", async () => {
  const huge = radiance(16384, 8192);
  huge.arrayBuffer = () => assert.fail("unexpected full decode");
  await assert.rejects(hdriImage(huge.name, huge), /Unsupported HDRI size/);
  const oversized = radiance(1, 1);
  Object.defineProperty(oversized, "size", { value: hdriPreviewLimit + 1 });
  oversized.slice = () => assert.fail("unexpected header read");
  await assert.rejects(
    hdriImage(oversized.name, oversized),
    /Unsupported HDRI size/,
  );
  await assert.rejects(hdriImage("missing.exr", new Blob(["invalid"])));
  await assert.rejects(hdriImage("empty.hdr", radiance(2, 1)));
});
