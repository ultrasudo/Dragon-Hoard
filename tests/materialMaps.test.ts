import { readTextureDrop } from "../src/textureDrop";
import { surfaceMaps, unpackChannels } from "../src/surfaceMaps";
import assert from "node:assert/strict";
import { test } from "node:test";
import { suggestHdri } from "../src/hdri";
import { identifyMap } from "../src/materialMaps";
import { sortTextures, materialUpload } from "../src/materialImport";
import { checkModel, materialsFor } from "../src/modelFiles";
import { validLibraryName } from "../src/library";
import { assetPaths } from "../src/assetFiles";

test("map hints recognize common texture naming conventions without swallowing material names", () => {
  for (const [suffix, map] of [
    ["Base_Color", "Base color"],
    ["diff", "Base color"],
    ["COL", "Base color"],
    ["BC", "Base color"],
    ["Normal", "Normal"],
    ["nrm", "Normal"],
    ["nor_gl", "Normal GL"],
    ["NormalDX", "Normal DX"],
    ["normal_directx", "Normal DX"],
    ["AmbientOcclusion", "Ambient occlusion"],
    ["ao", "Ambient occlusion"],
    ["Rough", "Roughness"],
    ["Metalness", "Metallic"],
    ["Height", "Height"],
    ["HeightMap", "Height"],
    ["DISP16", "Displacement"],
    ["Displacement32", "Displacement"],
    ["Displacement_Map", "Displacement"],
    ["Displace", "Displacement"],
    ["opacity", "Opacity"],
    ["refraction", "Refraction"],
    ["Refract", "Refraction"],
    ["REFR", "Refraction"],
    ["Refraction_Color", "Refraction"],
    ["RefractionMask", "Refraction"],
    ["RefractionMap", "Refraction"],
    ["Transmission_Weight", "Transmission"],
    ["transmission", "Transmission"],
    ["IOR", "IOR"],
    ["Refraction_IOR", "IOR"],
    ["Index_of_Refraction", "IOR"],
    ["Emissive", "Emission"],
    ["ORM", "ORM"],
    ["OcclusionRoughnessMetallic", "ORM"],
    ["RMA", "RMA"],
    ["spec", "Specular"],
    ["Gloss", "Glossiness"],
    ["Bump", "Bump"],
  ]) {
    assert.deepEqual(
      identifyMap("Red_Brick_01-2K_" + suffix + ".tif"),
      { name: "Red_Brick_01", map },
      suffix,
    );
  }
  assert.deepEqual(identifyMap("NormalStone_Albedo_2048.png"), {
    name: "NormalStone",
    map: "Base color",
  });
  assert.deepEqual(identifyMap("Gold_4K-JPG_NormalGL.jpg"), {
    name: "Gold",
    map: "Normal GL",
  });
  assert.deepEqual(identifyMap("Metal_Plate_02_rough_2k.exr"), {
    name: "Metal_Plate_02",
    map: "Roughness",
  });
  assert.deepEqual(identifyMap("Tree/Textures/4k/Normal.png"), {
    name: "Tree",
    map: "Normal",
  });
  assert.deepEqual(identifyMap("Bark_Custom.png"), {
    name: "Bark_Custom",
    map: "Other",
  });
});

test("height and displacement coexist on one card and explicit map assignments take priority", async () => {
  const rows = await sortTextures(
    ["Rock_Height_4K.png", "Rock_Disp_4K.exr", "Rock_Displacement_2K.tif"].map(
      (name) => new File(["map"], name),
    ),
  );
  assert.ok(rows.every((row) => row.group === "Rock"));
  const { primary, model } = materialUpload("Rock", rows);
  assert.equal(model.primaryMap?.map, "Height");
  assert.deepEqual(
    model.materials.map((m) => m.map),
    ["Displacement", "Displacement"],
  );
  const path = "Rock/" + primary.name;
  const files = assetPaths(path, { model, formats: [], previews: [] });
  const maps = surfaceMaps(materialsFor(path, files.model!, "4K"));
  assert.equal(maps.get("Height")?.path, path);
  assert.equal(
    maps.get("Displacement")?.path,
    "Rock/Materials/4K/Rock_Disp_4K.exr",
  );
  assert.equal(
    suggestHdri("Sky_Displacement.exr", { width: 2048, height: 1024 }, "Auto"),
    false,
  );
  const legacy = surfaceMaps([
    { path: "Rock_disp.exr", map: "Height", quality: "4K" },
  ]);
  assert.equal(legacy.get("Height")?.path, "Rock_disp.exr");
  assert.ok(!legacy.has("Displacement"));
});

test("a mixed drop yields one card per material, keeps unrecognized maps, and never promotes EXRs to HDRIs", async () => {
  const rows = await sortTextures(
    [
      "Rock_nor_gl_4K.exr",
      "Wood_2k_normal.png",
      "rock_diff_2k.png",
      "Wood_BaseColor_2k.png",
      "Rock_4K_diff.png",
      "Rock_2k_rough.png",
      "Rock_2k.exr",
    ].map((name) => new File(["map"], name)),
  );
  assert.deepEqual(
    [...new Set(rows.map((row) => row.group))],
    ["Rock", "Wood"],
  );
  assert.equal(rows.length, 7);
  assert.equal(rows[6].map, "Other");
  const { primary, model } = materialUpload(
    "Rock",
    rows.filter((row) => row.group === "Rock"),
  );
  assert.equal(primary.name, "Rock_4K_diff.png");
  assert.deepEqual(
    model.materials.map((m) => [m.quality, m.map]),
    [
      ["4K", "Normal GL"],
      ["2K", "Base color"],
      ["2K", "Roughness"],
      ["2K", "Other"],
    ],
  );
  assert.deepEqual(model.primaryMap, {
    name: "Rock",
    quality: "4K",
    map: "Base color",
  });
  const { model: paths } = assetPaths("Rock/" + primary.name, {
    model,
    formats: [],
    previews: [],
  });
  const selected = materialsFor("Rock/" + primary.name, paths!, "2K");
  assert.deepEqual(selected.map((m) => m.map).sort(), [
    "Base color",
    "Other",
    "Roughness",
  ]);
  assert.equal(materialsFor("Rock/" + primary.name, paths!, "4K").length, 2);
});

test("standalone material metadata is limited to safe names, map roles, and real image files", () => {
  const primaryMap = {
    name: "Wall",
    quality: "4K",
    map: "Base color",
  } as const;
  const model = {
    primaryMap,
    variants: [],
    materials: [{ path: "Wall_N.png", quality: "4K", map: "Normal" }],
  } as const;
  const check = (value: unknown, file = "Wall.png") =>
    checkModel(
      value as Parameters<typeof checkModel>[0],
      [],
      validLibraryName,
      file,
    );
  check(model);
  assert.throws(() => check(model, "Wall.exe"));
  for (const patch of [
    { name: "../bad" },
    { quality: "1mm" },
    { map: "unknown" },
    { path: "file" },
  ])
    assert.throws(() =>
      check({ ...model, primaryMap: { ...primaryMap, ...patch } }),
    );
  for (const patch of [
    { map: "unknown" },
    { path: "Wall.png" },
    { path: "../../Wall.png" },
    { path: "Wall.exe" },
  ])
    assert.throws(() =>
      check({ ...model, materials: [{ ...model.materials[0], ...patch }] }),
    );
});

test("preview chooses level-specific roles over shared maps and unpacks channels without losing alpha", () => {
  const selected = surfaceMaps([
    { path: "Brick_normal.png", quality: "2K", map: "Roughness" },
    { path: "Brick_rough.png", quality: "Shared" },
    { path: "Brick_nor_dx.png", quality: "2K" },
    { path: "unclassified.png", quality: "Shared" },
  ]);
  assert.equal(selected.get("Roughness")?.path, "Brick_normal.png");
  assert.equal(selected.get("Normal DX")?.path, "Brick_nor_dx.png");
  assert.equal(selected.size, 2);
  const channels = new Uint8ClampedArray([11, 22, 33, 44, 55, 66, 77, 88]);
  unpackChannels("RMA", channels);
  assert.deepEqual([...channels], [33, 11, 22, 44, 77, 55, 66, 88]);
  unpackChannels("Glossiness", channels);
  assert.deepEqual([...channels], [33, 244, 22, 44, 77, 200, 66, 88]);
});

test("sorts camel case names, packed aliases and a plain color file alongside its named maps", async () => {
  const rows = await sortTextures(
    [
      "DarkOakBaseColor.png",
      "DarkOakNormalDX.png",
      "DarkOakRoughness.png",
      "Wall_ao_rough_metal_4k.jpg",
      "Wall_diff_4k.jpg",
      "Tile.png",
      "Tile_ao.png",
      "Tile_nrm.png",
      "Unknown.png",
    ].map((name) => new File(["map"], name)),
  );
  assert.deepEqual(
    rows.map(({ group, map }) => [group, map]),
    [
      ["DarkOak", "Base color"],
      ["DarkOak", "Normal DX"],
      ["DarkOak", "Roughness"],
      ["Wall", "ORM"],
      ["Wall", "Base color"],
      ["Tile", "Base color"],
      ["Tile", "Ambient occlusion"],
      ["Tile", "Normal"],
      ["Unknown", "Other"],
    ],
  );
});

test("folder drops read every directory batch, separate generic names and skip non-images", async () => {
  function folder(name: string, entries: unknown[]) {
    return {
      isDirectory: true,
      name,
      createReader() {
        let i = 0;
        return {
          readEntries(resolve: (batch: unknown[]) => void) {
            resolve(entries.slice(i, ++i));
          },
        };
      },
    } as unknown as FileSystemDirectoryEntry;
  }
  const sources = ["Brick", "Moss"].map((name) =>
    folder(name, [
      folder(
        "Textures",
        ["Color.png", "Normal.png", "LICENSE.txt"].map((file) => ({
          name: file,
          isFile: true,
          fullPath: "/" + name + "/Textures/4K/" + file,
          file: (resolve: (item: File) => void) =>
            resolve(new File(["data"], file)),
        })),
      ),
    ]),
  );
  const input = await readTextureDrop(sources, new AbortController().signal);
  assert.equal(input.skipped, 2);
  const rows = await sortTextures(input.files, undefined, input.paths);
  assert.deepEqual(
    rows.map((row) => [row.group, row.quality, row.map]),
    [
      ["Brick", "4K", "Base color"],
      ["Brick", "4K", "Normal"],
      ["Moss", "4K", "Base color"],
      ["Moss", "4K", "Normal"],
    ],
  );
  await assert.rejects(readTextureDrop(sources, AbortSignal.abort()), {
    name: "AbortError",
  });
});

test("glass maps stay together without treating refraction as color, opacity or an HDRI", async () => {
  const rows = await sortTextures(
    [
      "TintedGlass_4K.png",
      "TintedGlassRefraction_4K.exr",
      "TintedGlass_Opacity_4K.tif",
      "TintedGlass_IOR_4K.png",
      "TintedGlass_Transmission_4K.png",
    ].map((name) => new File(["map"], name)),
  );
  assert.deepEqual(
    rows.map((row) => [row.group, row.map]),
    [
      ["TintedGlass", "Base color"],
      ["TintedGlass", "Refraction"],
      ["TintedGlass", "Opacity"],
      ["TintedGlass", "IOR"],
      ["TintedGlass", "Transmission"],
    ],
  );
  assert.equal(
    suggestHdri("Glass_Refraction.exr", { width: 4096, height: 2048 }, "Auto"),
    false,
  );
  assert.equal(identifyMap("Glass_Reflection.png").map, "Other");
  assert.equal(identifyMap("Glass_R.png").map, "Roughness");
  assert.deepEqual(identifyMap("Glass/Textures/4k/Refraction.png"), {
    name: "Glass",
    map: "Refraction",
  });
});

test("the preview uses refraction as a transmission mask, keeps opacity independent and leaves IOR for inspection", async () => {
  const { surfaceMaterial } = await import("../src/MaterialPreview");
  const { Texture } = await import("three");
  const refraction = new Texture(),
    opacity = new Texture(),
    transmission = new Texture();
  const glass = surfaceMaterial(
    new Map([
      ["Refraction", refraction],
      ["Opacity", opacity],
    ]),
  );
  assert.equal(glass.transmissionMap, refraction);
  assert.equal(glass.transmission, 1);
  assert.ok(glass.thickness > 0);
  assert.equal(glass.alphaMap, opacity);
  const explicit = surfaceMaterial(
    new Map([
      ["Transmission", transmission],
      ["Refraction", refraction],
    ]),
  );
  assert.equal(explicit.transmissionMap, transmission);
  assert.equal(explicit.alphaMap, null);
  const plain = surfaceMaterial(new Map([["Opacity", opacity]]));
  assert.equal(plain.transmission, 0);
  assert.equal(surfaceMaps([{ path: "Glass_ior.png", quality: "4K" }]).size, 0);
});
