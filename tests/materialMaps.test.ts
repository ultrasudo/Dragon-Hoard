import assert from "node:assert/strict";
import { test } from "node:test";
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
    ["DISP16", "Height"],
    ["opacity", "Opacity"],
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
