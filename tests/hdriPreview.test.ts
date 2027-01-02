import assert from "node:assert/strict";
import { test } from "node:test";
import { hdriDimensions, hdriImage } from "../src/hdriImage";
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
  const huge = radiance(16384, 8193);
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

test("16K HDR headers are accepted and the decoder reads bounded strips", async () => {
  const full = radiance(16384, 8192);
  Object.defineProperty(full, "size", { value: 800 * 1024 ** 2 });
  assert.deepEqual(await hdriDimensions(full.name, full), {
    width: 16384,
    height: 8192,
  });

  const row = [2, 2, 64, 0];
  for (const value of [255, 0, 0, 128]) {
    for (let left = 16384; left > 0; left -= 127)
      row.push(128 + Math.min(left, 127), value);
  }
  const file = radiance(16384, 256, Array(256).fill(row).flat());
  file.arrayBuffer = () => assert.fail("unexpected full decode");
  const { width, height, rgba } = await hdriImage(file.name, file);
  assert.deepEqual([width, height], [1600, 25]);
  assert.deepEqual([...rgba.slice(-4)], [188, 0, 0, 255]);
  await assert.rejects(hdriImage(file.name, file.slice(0, -1)));
});

test("EXR strips stay upright across nonzero data windows, including a partial last strip", async () => {
  const int = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeInt32LE(value);
    return bytes;
  };
  const attribute = (name: string, type: string, data: Buffer) =>
    Buffer.concat([
      Buffer.from(name + "\0" + type + "\0"),
      int(data.length),
      data,
    ]);
  const channels = ["B", "G", "R"].map((name) =>
    Buffer.concat([Buffer.from(name + "\0"), int(1), int(0), int(1), int(1)]),
  );
  const rows = 131;
  const header = Buffer.concat([
    Buffer.from("762f310102000000", "hex"),
    attribute(
      "channels",
      "chlist",
      Buffer.concat([...channels, Buffer.alloc(1)]),
    ),
    attribute("compression", "compression", Buffer.alloc(1)),
    attribute(
      "dataWindow",
      "box2i",
      Buffer.concat([int(0), int(-5), int(0), int(rows - 6)]),
    ),
    Buffer.alloc(1),
  ]);
  const table = Buffer.alloc(8 * rows);
  const chunks = Array.from({ length: rows }, (_, i) => {
    const data = Buffer.alloc(6);
    data.writeUInt16LE(0x3c00, 4 - 2 * (i % 3));
    table.writeBigUInt64LE(
      BigInt(header.length + table.length + i * 14),
      i * 8,
    );
    return Buffer.concat([int(i - 5), int(6), data]);
  });
  const file = new File([Buffer.concat([header, table, ...chunks])], "sky.exr");
  file.arrayBuffer = () => assert.fail("unexpected full decode");
  const { rgba } = await hdriImage(file.name, file);
  assert.deepEqual(
    [...rgba.slice(127 * 4, 130 * 4)],
    [0, 188, 0, 255, 0, 0, 188, 255, 188, 0, 0, 255],
  );
  table.writeBigUInt64LE(0n);
  await assert.rejects(
    hdriImage(file.name, new Blob([Buffer.concat([header, table, ...chunks])])),
  );
});

test("an HDR file assigned to displacement keeps linear red values without panorama tone mapping", async () => {
  const file = radiance(2, 1, [128, 0, 0, 128, 255, 0, 0, 128]);
  const { rgba } = await hdriImage(file.name, file, undefined, "displacement");
  assert.deepEqual([...rgba], [128, 128, 128, 255, 255, 255, 255, 255]);
});
