import assert from "node:assert/strict";
import { test } from "node:test";
import { assetPaths, checkFiles, type AssetFiles } from "../src/assetFiles";
import { validLibraryName } from "../src/library";
import { materialsFor, suggestVariant, type Material } from "../src/modelFiles";

const dep: Material = {
  path: "Dependencies/Nodes/Noise.sbs",
  quality: "Shared",
  dependency: true,
};
const primary = "Rock.sbs";
const files = (materials: Material[], name = primary): AssetFiles => ({
  formats: [],
  previews: [],
  model: { variants: [suggestVariant(name)], materials },
});
test("Substance dependencies stay beside the graph in every selection while exported maps use their own quality", () => {
  const data = files([
    dep,
    { quality: "2K", path: "color.png", map: "Base color" },
    { quality: "4K", path: "color.png", map: "Base color" },
  ]);
  checkFiles(data, validLibraryName, primary);
  const { model } = assetPaths("Rock/" + primary, data);
  assert.equal(model!.materials[0].path, "Rock/Dependencies/Nodes/Noise.sbs");
  for (const level of ["2K", "4K"]) {
    assert.deepEqual(
      materialsFor("Rock/" + primary, model!, level).map((m) => [
        m.name,
        m.path,
      ]),
      [
        [dep.path, "Rock/" + dep.path],
        ["color.png", "Rock/Materials/" + level + "/color.png"],
      ],
    );
  }
});
test("reject unsafe dependency paths, disguised maps, conflicting exports and non-Substance owners", () => {
  const check = (items: Material[], owner = primary) =>
    checkFiles(files(items, owner), validLibraryName, owner);
  for (const owner of ["Rock.sbs", "Rock.sbsar", "Rock.sbsrar"])
    check([dep], owner);
  assert.throws(() => check([dep], "Rock.fbx"));
  for (const path of [
    "../evil.png",
    "/absolute",
    "./noise.sbs",
    "Textures\\a.png",
    "Rock.sbs",
    "License/terms.txt",
    "Formats/Other.sbs",
    "Previews/image.png",
    "Materials/4K/test.png",
    "Part.dragon-hoard.json",
  ]) {
    assert.throws(() => check([{ ...dep, path }]), path);
  }
  for (const patch of [
    { quality: "2K" },
    { dependency: false },
    { path: "Input.png", map: "Normal" },
    { path: "Sky.hdr", hdri: true },
  ]) {
    assert.throws(() => check([{ ...dep, ...patch } as Material]));
  }
  const map: Material = { quality: "2K", path: "Inputs/Mask.png" };
  for (const items of [
    [map, { ...dep, path: "inputs/mask.png" }],
    [{ ...dep, path: "Inputs/Mask.png" }, map],
    [dep, { ...dep, path: "Dependencies" }],
  ])
    assert.throws(() => check(items));
});
