import assert from "node:assert/strict";
import { test } from "node:test";
import { materialQuality } from "../src/modelFiles";
import { prepareMaterials, readTextureSize } from "../src/textureSize";

// Only the header is needed, even for a 16K texture.
function pngHeader(width: number, height: number) {
  const bytes = Buffer.alloc(24);
  bytes.write("89504e470d0a1a0a0000000d49484452", "hex");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

test("auto quality uses the longest pixel edge before file and folder labels", async () => {
  const texture = new File([pngHeader(128, 256)], "Bark_4K.png");
  Object.defineProperty(texture, "webkitRelativePath", {
    value: "High/Textures/Bark_4K.png",
  });
  const [item] = await prepareMaterials([texture], "Auto");
  assert.equal(item.path, texture.webkitRelativePath);
  assert.deepEqual(item.dimensions, { width: 128, height: 256 });
  assert.equal(item.quality, "256");
  for (const [index, label] of [
    "128",
    "256",
    "512",
    "1K",
    "2K",
    "4K",
    "8K",
    "16K",
  ].entries()) {
    const width = 128 * 2 ** index;
    assert.equal(materialQuality("plain.png", { width, height: 128 }), label);
  }
  assert.equal(
    materialQuality("wrong_8K.png", { width: 900, height: 600 }),
    "Shared",
  );
});

test("manual choices skip detection and unreadable or archived materials retain name hints", async () => {
  const file = new File([pngHeader(128, 128)], "wrong_4K.png");
  file.slice = () => assert.fail("manual choice should skip reading");
  assert.equal((await prepareMaterials([file], "Raw"))[0].quality, "Raw");
  const unavailable = new File([], "unavailable_2K.png");
  unavailable.slice = () => {
    throw new Error("unavailable");
  };
  const batch = await prepareMaterials(
    [
      new File([], "Textures_raw.zip"),
      new File(["broken"], "roughness_512.jpg"),
      unavailable,
      new File([], ".hidden.png"),
      new File(["settings"], "surface.mtl"),
      new File([pngHeader(2048, 1024)], "normal.png"),
    ],
    "Auto",
  );
  assert.deepEqual(
    batch.map((m) => m.quality),
    ["Raw", "512", "2K", "Shared", "2K"],
  );
});

test("texture reads are bounded and skip non-image attachments", async () => {
  const requests: number[] = [];
  const read = async (limit: number) => {
    requests.push(limit);
    return pngHeader(16384, 16384);
  };
  assert.equal(await readTextureSize("archive.zip", read), undefined);
  assert.deepEqual(await readTextureSize("normal.png", read), {
    width: 16384,
    height: 16384,
  });
  assert.equal(requests.length, 1);
  assert.ok(requests[0] > 0 && requests[0] <= 64 * 1024);
});

test("a TIFF with its directory after the pixel data needs only a second small read", async () => {
  const directory = 2 ** 25;
  const reads: number[] = [];
  const size = await readTextureSize(
    "Roughness.tiff",
    async (limit, offset) => {
      reads.push(offset);
      assert.ok(limit <= 64 * 1024);
      return offset === directory
        ? Buffer.from(
            "020000010400010000000010000001010400010000000008000000000000",
            "hex",
          )
        : Buffer.from("49492a0000000002", "hex");
    },
  );
  assert.deepEqual(size, { width: 4096, height: 2048 });
  assert.deepEqual(reads, [0, directory]);
});

test("game and HDR texture headers expose dimensions without decoding pixels", async () => {
  const dds = Buffer.alloc(128);
  dds.write("DDS ");
  dds.writeUInt32LE(124, 4);
  dds.writeUInt32LE(512, 12);
  dds.writeUInt32LE(1024, 16);
  const hdr = "#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1024 +X 2048\n";
  const exr = Buffer.concat([
    Buffer.from("762f310102000000", "hex"),
    Buffer.from("comments\0string\0\x03\0\0\0abc"),
    Buffer.from("dataWindow\0box2i\0\x10\0\0\0"),
    Buffer.from("feffffff01000000fd0f000000080000", "hex"),
  ]);
  const batch = await prepareMaterials(
    [
      new File([dds], "Normal.dds"),
      new File([hdr], "Light.hdr"),
      new File([exr], "Surface.exr"),
      new File([exr.subarray(0, -2)], "truncated.exr"),
    ],
    "Auto",
  );
  assert.deepEqual(
    batch.map((m) => m.dimensions),
    [
      { width: 1024, height: 512 },
      { width: 2048, height: 1024 },
      { width: 4096, height: 2048 },
      undefined,
    ],
  );
});
