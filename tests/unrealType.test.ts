import { test } from "node:test";
import assert from "node:assert/strict";
import { readUnrealType } from "../src/unrealType";
import { thumbnailData } from "../src/unrealPackage";
import { packageSource, embeddedImage } from "../src/packageSource";
import { readFile } from "node:fs/promises";

function words(...values: number[]) {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => b.writeInt32LE(value, i * 4));
  return b;
}

function text(value: string, wide = false) {
  const bytes = Buffer.from(value + "\0", wide ? "utf16le" : "utf8");
  return Buffer.concat([words(wide ? -bytes.length / 2 : bytes.length), bytes]);
}

// Tiny package summaries with the same versioned field order as UE. No
// external files or actual mesh/texture data are needed for these tests.
function editorPackage(
  ue5: number,
  table: "thumbnail" | "registry",
  record: Buffer,
) {
  const offset = 32768;
  const header = Buffer.concat([
    words(-1641380927, ue5 ? -9 : -7, 864, 522, ...(ue5 ? [ue5] : []), 0),
    ...(ue5 >= 1016 ? [Buffer.alloc(20), words(65536)] : []),
    words(1),
    Buffer.alloc(20),
    ...(ue5 < 1016 ? [words(65536)] : []),
    text("/Game/Rock"),
    words(0, 3, 512),
    ...(ue5 >= 1008 ? [words(0, 0)] : []),
    text("loc"),
    words(0, 0, 1, 1024, 1, 996),
    ...(ue5 >= 1015 ? [words(0, 0, 0, 0)] : []),
    ...(ue5 >= 1014 ? [words(0)] : []),
    words(1120, 0, 0, 0, table === "thumbnail" ? offset : 0),
    ...(ue5 >= 1018 ? [words(0, 0)] : []),
    Buffer.alloc(ue5 >= 1016 ? 16 : 32),
    words(1, 1, 3),
    Buffer.alloc(10),
    text("Engine"),
    Buffer.alloc(10),
    text("Engine"),
    words(0, 0, 0, 0, table === "registry" ? offset : 0),
  ]);
  const data = Buffer.alloc(65536);
  header.copy(data);
  record.copy(data, offset);
  return data;
}

function inspect(name: string, data: Buffer) {
  return readUnrealType(name, async (offset, length) =>
    data.subarray(offset, offset + length),
  );
}

test("UE4 and UE5 registry metadata outrank filename conventions and referenced classes", async () => {
  for (const version of [0, 1009, 1015, 1018]) {
    const data = editorPackage(
      version,
      "registry",
      Buffer.concat([
        words(0, 0, 2),
        text("Internal"),
        text("Texture2D"),
        words(1),
        text("Tag"),
        text("StaticMesh"),
        text("SM_Rock", true),
        text("/Script/Engine.MaterialInstanceConstant"),
        words(0),
      ]),
    );
    const reads: number[] = [];
    const result = await readUnrealType(
      "Props/SM_Rock.uasset",
      async (offset, length) => {
        reads.push(offset);
        assert.ok(length <= 16384);
        return data.subarray(offset, offset + length);
      },
    );
    assert.equal(result.source, "registry");
    assert.equal(result.label, "Material Instance");
    assert.equal(result.className, "MaterialInstanceConstant");
    assert.deepEqual(reads, [0, 32768]);
  }
});

test("thumbnail index identifies the right object without reading any thumbnail image", async () => {
  const data = editorPackage(
    0,
    "thumbnail",
    Buffer.concat([
      words(2),
      text("BlueprintGeneratedClass"),
      text("Rock_C"),
      words(1000),
      text("Blueprint"),
      text("Rock"),
      words(2000),
    ]),
  );
  assert.equal((await inspect("Rock.uasset", data)).label, "Blueprint");
});

test("Unreal import reads the selected embedded image and ignores bad offsets, oversized or missing thumbnails", async () => {
  const png = await readFile("docs/screenshots/update.png");
  const data = editorPackage(
    1018,
    "thumbnail",
    Buffer.concat([
      words(2),
      text("Internal"),
      text("Other"),
      words(1000),
      text("Material"),
      text("Rock"),
      words(2000),
    ]),
  );
  const preview = () => {
    const file = new File([Uint8Array.from(data)], "Rock.uasset");
    const { read } = packageSource(file, "", new AbortController().signal);
    return thumbnailData(file.name, read);
  };
  assert.equal(await preview(), undefined);
  Buffer.concat([words(256, 256, png.length), png]).copy(data, 2000);
  const image = await preview();
  assert.ok(image);
  assert.equal(embeddedImage(image)?.type, "image/png");
  assert.deepEqual(Buffer.from(image), png);
  data.writeInt32LE(32768, 2000);
  assert.equal(await preview(), undefined);
  words(256, 256, 65535).copy(data, 2000);
  assert.equal(await preview(), undefined);
  assert.equal(embeddedImage(Buffer.from("invalid")), undefined);
});

test("bad, unsupported and ambiguous packages do not report arbitrary embedded names as classes", async () => {
  const broken = editorPackage(0, "registry", words(0, 0, 1, -2147483648));
  for (const bytes of [
    broken,
    broken.subarray(0, 100),
    Buffer.from("Texture2D StaticMesh"),
  ])
    assert.equal((await inspect("Rock.uasset", bytes)).source, "unknown");
  const hint = await inspect("T_Rock.uasset", broken);
  assert.equal(hint.source, "filename");
  assert.equal(hint.label, "Texture");
  assert.equal((await inspect("Room.umap", Buffer.alloc(0))).label, "Level");
});

test("cooked unversioned packages resolve the primary export, not the first imported type", async () => {
  const names = ["Class", "Texture2D", "StaticMesh", "Oak", "Leaf"];
  const nameTable = Buffer.concat(
    names.flatMap((name) => [text(name), words(0)]),
  );
  const imports = 256 + nameTable.length;
  const exports = imports + 64;
  const end = exports + 192;
  const summary = Buffer.concat([
    words(-1641380927, -8, 0, 0, 0, 0, 0, end),
    text("/Game/Props/Oak"),
    words(
      -2147483648,
      names.length,
      256,
      0,
      imports,
      0,
      0,
      2,
      exports,
      2,
      imports,
      end,
    ),
  ]);
  const data = Buffer.alloc(end);
  summary.copy(data);
  nameTable.copy(data, 256);
  words(0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0).copy(data, imports);
  words(-1, 0, 0, 0, 4).copy(data, exports);
  words(-2, 0, 0, 0, 3).copy(data, exports + 96);
  const type = await inspect("Oak.uasset", data);
  assert.deepEqual(type, {
    className: "StaticMesh",
    source: "export",
    label: "Static Mesh",
  });
  assert.equal((await inspect("Renamed.uasset", data)).className, "StaticMesh");
  words(-5).copy(data, exports + 96);
  assert.equal((await inspect("Oak.uasset", data)).source, "unknown");
});

test("renamed Blueprint packages pair the generated class with the source asset", async () => {
  const data = editorPackage(
    0,
    "registry",
    Buffer.concat([
      words(0, 0, 2),
      text("Door"),
      text("Blueprint"),
      words(0),
      text("Door_C"),
      text("BlueprintGeneratedClass"),
      words(0),
    ]),
  );
  assert.equal((await inspect("Renamed.uasset", data)).className, "Blueprint");
  const ambiguous = editorPackage(
    0,
    "registry",
    Buffer.concat([
      words(0, 0, 2),
      text("Door"),
      text("Blueprint"),
      words(0),
      text("Glass"),
      text("Material"),
      words(0),
    ]),
  );
  assert.equal((await inspect("Renamed.uasset", ambiguous)).source, "unknown");
});
