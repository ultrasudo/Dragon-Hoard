import { addMaterialDrop } from "../src/materialReimport";
import assert from "node:assert/strict";
import { test } from "node:test";
import { assetPaths, checkFiles, type AssetFiles } from "../src/assetFiles";
import { validLibraryName } from "../src/library";
import {
  materialMetadata,
  materialsFor,
  suggestVariant,
  type Material,
} from "../src/modelFiles";

import {
  materialGroups,
  groupUpload,
  references,
  dependencyStatus,
} from "../src/substanceImport";
import { readTextureDrop } from "../src/textureDrop";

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
  check([{ ...dep, path: "Materials/Noise.sbs" }]);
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

function fixture(items: Record<string, string>) {
  return Object.entries(items).map(([path, text]) => {
    const file = new File([text], path.split("/").pop()!);
    if (path.includes("/"))
      Object.defineProperty(file, "webkitRelativePath", { value: path });
    return file;
  });
}
async function drop(items: Record<string, string>) {
  const signal = new AbortController().signal;
  return materialGroups(await readTextureDrop(fixture(items), signal), signal);
}

test("a mixed material drop follows local SBS links, separates inputs from exported maps and matches the published archive", async () => {
  const { groups, skipped } = await drop({
    "Rock/Rock.sbsrar": "archive",
    "Rock/Rock.sbs":
      '<filename v="Nodes/Noise.sbs"/><filename v="sbs://builtin.sbs"/><filename v="Missing.sbs"/>',
    "Rock/Nodes/Noise.sbs":
      '<filename v="../Inputs/Mask%20A.png"/><filename v="Noise.sbs"/>',
    "Rock/Inputs/Mask A.png": "input",
    "Rock/Rock_NormalDX_2k.png": "map",
    "Rock/License.txt": "text",
    "Sand/Sand.sbsar": "archive",
    "Sand/Dependencies/Detail.sbs": "input",
    "Sand/Dependencies/config.json": "input",
    "Wood_BaseColor_4K.tif": "map",
  });
  assert.equal(skipped, 1);
  assert.equal(groups.length, 3);
  const rock = groups.find((g) => g.name === "Rock")!;
  assert.deepEqual(
    rock.project?.required.filter(
      (path) => !rock.project?.dependencies.some((item) => item.path === path),
    ),
    ["Missing.sbs"],
  );
  assert.deepEqual(
    rock.rows.map((row) => row.map),
    ["Normal DX"],
  );
  const { primary, formats, model } = groupUpload(rock);
  assert.equal(primary.name, "Rock.sbs");
  assert.deepEqual(
    formats.map((f) => f.name),
    ["Rock.sbsrar"],
  );
  assert.deepEqual(
    model.materials
      .filter((m) => m.dependency)
      .map((m) => m.path)
      .sort(),
    ["Inputs/Mask A.png", "Nodes/Noise.sbs"],
  );
  assert.equal(
    groups.find((g) => g.name === "Sand")?.project?.dependencies.length,
    2,
  );
  assert.equal(groups.find((g) => g.name === "Wood")?.rows.length, 1);
});

test("loose dependencies use the declared relative path, without resolving external locations", async () => {
  const { groups } = await drop({
    "Wall.sbs":
      '<filename v="sub\\Noise.sbs"/><filepath v="mask.png"/><filename v="../Outside.sbs"/><filename v="https://example.org/file"/>',
    "Noise.sbs": "graph",
    "mask.png": "image",
    "Wall.sbsar": "archive",
  });
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].project!.dependencies.map((d) => d.path).sort(), [
    "mask.png",
    "sub/Noise.sbs",
  ]);
  assert.ok(groups[0].project!.required.includes("../Outside.sbs"));
});

test("a shared parent directory does not mix up the dependency folders of unrelated materials", async () => {
  const { groups } = await drop({
    "Batch/Brick.sbs": '<filename v="Dependencies/Cracks.sbs"/>',
    "Batch/Dependencies/Cracks.sbs": "graph",
    "Batch/Tile.sbsrar": "compiled",
    "Batch/Tile_dependencies/Shapes.sbs": "graph",
    "Batch/Paint.sbs": "graph",
    "Batch/Paint/Resources/Palette.png": "provided image",
  });
  const dependencies = (name: string) =>
    groups
      .find((g) => g.name === name)
      ?.project?.dependencies.map((dep) => dep.path);
  assert.deepEqual(dependencies("Brick"), ["Dependencies/Cracks.sbs"]);
  assert.deepEqual(dependencies("Tile"), ["Tile_dependencies/Shapes.sbs"]);
  assert.deepEqual(dependencies("Paint"), ["Paint/Resources/Palette.png"]);
});

test("a source with generic loose maps owns them and a reference outside the project cannot swallow a separate material", async () => {
  const batch = await drop({
    "Stone.sbsar": "archive",
    "Color.png": "base",
    "Normal.png": "normal",
  });
  assert.equal(batch.groups.length, 1);
  assert.equal(batch.groups[0].rows.length, 2);
  const siblings = await drop({
    "Rock/Rock.sbs": '<filename v="../Wood.sbs"/>',
    "Wood.sbs": "separate graph",
  });
  assert.equal(siblings.groups.length, 2);
});

test("versioned material libraries join parallel USD, Substance and texture trees without mixing dependencies", async () => {
  const names = [
    "KB3D_ASK_TRArmoredGlass",
    "KB3D_ASK_TrimHeatShield",
    "KB3D_ASK_TrimHeatShieldB",
  ];
  const batch: Record<string, string> = {};
  for (const name of names) {
    batch["7.0.0/Materials/" + name + "/" + name + ".usd"] = "usd";
    batch["7.0.0/Substances/" + name + "/" + name + ".sbs"] =
      '<filename v="dependencies/Blend_[HR].sbsar"/><filepath v="../../Textures/exr4k/' +
      name +
      '_height.exr"/>';
    batch["7.0.0/Substances/" + name + "/dependencies/Blend_[HR].sbsar"] = name;
    batch["7.0.0/Substances/" + name + "/dependencies/Curvature_Advanced.sbs"] =
      name;
    batch["7.0.0/Textures/exr4k/" + name + "_height.exr"] = "height";
    batch["7.0.0/Textures/png4k/" + name + "_basecolor.png"] = "color";
    batch["7.0.0/Textures/png4k/" + name + "_normal.png"] = "normal";
  }
  const { groups, skipped } = await drop(batch);
  assert.equal(groups.length, 3);
  assert.equal(skipped, 0);
  for (const name of names) {
    const group = groups.find((group) => group.name === name)!;
    const { primary, formats, model } = groupUpload(group);
    assert.equal(primary.name, name + ".sbs");
    assert.deepEqual(
      formats.map((f) => f.name),
      [name + ".usd"],
    );
    assert.equal(model.materialSet, name);
    assert.deepEqual(group.rows.map((m) => m.map).sort(), [
      "Base color",
      "Height",
      "Normal",
    ]);
    assert.ok(group.rows.every((row) => row.quality === "4K"));
    assert.equal(group.project?.dependencies.length, 2);
    for (const item of group.project!.dependencies)
      assert.equal(await item.file.text(), name);
    assert.ok(!group.project!.required.some((path) => path.startsWith("../")));
    assert.ok(group.rows.every((row) => row.file.name.startsWith(name + "_")));
  }
});

test("USD material definitions without a Substance source still own their maps and unrelated models stay out", async () => {
  const { groups, skipped } = await drop({
    "Materials/Wood/Wood.usda": "usd",
    "Textures/png4k/Wood_metallic.png": "metal",
    "Textures/exr2k/Wood_height.exr": "height",
    "Models/Table.usd": "model",
  });
  assert.equal(skipped, 1);
  assert.equal(groups.length, 1);
  assert.equal(groupUpload(groups[0]).primary.name, "Wood.usda");
  assert.deepEqual(groups[0].rows.map((row) => row.quality).sort(), [
    "2K",
    "4K",
  ]);
});

test("separate releases and overlapping names keep independent texture and dependency trees", async () => {
  const input: Record<string, string> = {};
  for (const release of ["6.0.0", "7.0.0"]) {
    for (const name of ["Trim", "Trim_Metal"]) {
      const owner = release + "/" + name;
      input[release + "/Substances/" + name + "/" + name + ".sbs"] = "source";
      input[release + "/Substances/" + name + "/dependencies/shared.sbsar"] =
        owner;
      input[release + "/Materials/" + name + "/" + name + ".usdc"] = owner;
      input[release + "/Textures/png4k/" + name + "_roughness.png"] = owner;
    }
  }
  const { groups, skipped } = await drop(input);
  assert.equal(groups.length, 4);
  assert.equal(skipped, 0);
  for (const group of groups) {
    assert.equal(group.rows.length, 1);
    const expected = await group.project!.formats[0].text();
    assert.equal(await group.project!.dependencies[0].file.text(), expected);
    assert.equal(await group.rows[0].file.text(), expected);
    assert.equal(group.rows[0].map, "Roughness");
  }
});

test("loose extra files stay separate from maps and folder contents, with a choice for multiple materials", async () => {
  const signal = new AbortController().signal;
  const mixed = await readTextureDrop(
    fixture({
      "Stone_Height.exr": "height",
      "Stone_Disp.png": "displacement",
      "Guide.pdf": "notes",
      "Stone/ignored.txt": "not explicitly dropped",
    }),
    signal,
  );
  const first = await addMaterialDrop([], mixed, signal);
  assert.equal(first.skipped, 1);
  assert.equal(first.groups.length, 1);
  assert.deepEqual(
    groupUpload(first.groups[0]).formats.map((f) => f.name),
    ["Guide.pdf"],
  );
  assert.deepEqual(
    first.groups[0].rows.map((r) => r.map),
    ["Height", "Displacement"],
  );
  const repeat = await addMaterialDrop(first.groups, mixed, signal);
  assert.equal(repeat.duplicates, 3);
  const more = await addMaterialDrop(
    first.groups,
    await readTextureDrop(
      fixture({
        "Brick_BaseColor.png": "brick",
        "Notes.txt": "other",
      }),
      signal,
    ),
    signal,
  );
  assert.equal(more.groups.length, 2);
  assert.deepEqual(
    more.unassigned.map((f) => f.name),
    ["Notes.txt"],
  );
});

test("repeat drops in one dialog skip matching files and retain corrections, new maps and different sources", async () => {
  const signal = new AbortController().signal;
  const batch = {
    "Substances/Rock/Rock.sbs": "source",
    "Substances/Rock/dependencies/Noise.sbsar": "input",
    "Materials/Rock/Rock.usd": "layer",
    "Textures/png4k/Rock_normal.png": "map",
    "Wood_basecolor.png": "color",
  };
  const first = await addMaterialDrop(
    [],
    await readTextureDrop([...fixture(batch), ...fixture(batch)], signal),
    signal,
  );
  assert.equal(first.groups.length, 2);
  assert.equal(first.duplicates, 5);
  first.groups[0].rows[0].map = "Other";
  const second = await addMaterialDrop(
    first.groups,
    await readTextureDrop(
      fixture({ ...batch, "Textures/png2k/Rock_normal.png": "map" }),
      signal,
    ),
    signal,
  );
  assert.equal(second.groups.length, 2);
  assert.equal(second.duplicates, 5);
  assert.equal(second.groups[0].rows.length, 2);
  assert.equal(
    second.groups[0].rows.find((row) => row.quality === "4K")!.map,
    "Other",
  );
  assert.equal(second.groups[1].rows.length, 1);
  const changed = await addMaterialDrop(
    second.groups,
    await readTextureDrop(
      fixture({
        ...batch,
        "Substances/Rock/dependencies/Noise.sbsar": "other",
      }),
      signal,
    ),
    signal,
  );
  assert.equal(changed.groups.filter((g) => g.name === "Rock").length, 2);
});

test("a glass set keeps refraction maps with its USD and Substance files across resolutions", async () => {
  const name = "KB3D_ASK_TRArmoredGlass";
  const { groups } = await drop({
    ["Materials/" + name + "/" + name + ".usd"]: "layer",
    ["Substances/" + name + "/" + name + ".sbs"]:
      '<filename v="../../Textures/exr4k/' + name + '_refraction.exr"/>',
    ["Textures/exr4k/" + name + "_refraction.exr"]: "refraction",
    ["Textures/png2k/" + name + "_refraction.png"]: "refraction",
    ["Textures/png2k/" + name + "_opacity.png"]: "opacity",
  });
  assert.equal(groups.length, 1);
  const [glass] = groups;
  assert.deepEqual(glass.project!.required, []);
  assert.deepEqual(
    glass.rows.map((row) => [row.map, row.quality]),
    [
      ["Refraction", "4K"],
      ["Refraction", "2K"],
      ["Opacity", "2K"],
    ],
  );
  const { model, formats, primary } = groupUpload(glass);
  checkFiles(
    {
      model: { ...model, materials: model.materials.map(materialMetadata) },
      formats: formats.map((f) => f.name),
      previews: [],
    },
    validLibraryName,
    primary.name,
  );
});

test("Substance package self references never request a file, even inside dependencies", async () => {
  const internal = [
    '<filename v="?himself"/>',
    '<filepath v="./?himself"/>',
    "<resourcepath v='dependencies/%3Fhimself'/>",
  ].join("");
  const input =
    internal + '<filename v="himself.sbs"/><filename v="Missing.sbs"/>';
  assert.deepEqual(await references(new File([input], "Glass.sbs")), [
    "himself.sbs",
    "Missing.sbs",
  ]);

  const { groups } = await drop({
    "Substances/Glass/Glass.sbs":
      internal + '<filename v="dependencies/Variation.sbs"/>',
    "Substances/Glass/dependencies/Variation.sbs": input,
    "Substances/Glass/dependencies/himself.sbs": internal,
  });
  assert.equal(groups.length, 1);
  const project = groups[0].project!;
  assert.equal(project.dependencies.length, 2);
  assert.deepEqual(project.required, [
    "dependencies/Variation.sbs",
    "dependencies/himself.sbs",
    "dependencies/Missing.sbs",
  ]);
});

test("dependency review distinguishes files to add from paths to relink", () => {
  const links = [
    "./dependencies/Noise.sbs",
    "Dependencies/Noise.sbs",
    "./Inputs/mask.png",
    "../Outside.sbs",
    "C:/Art/Other.sbs",
  ];
  const inputs = [{ path: "dependencies/noise.sbs" }];
  assert.deepEqual(dependencyStatus(links, inputs), {
    missing: ["Inputs/mask.png"],
    external: ["../Outside.sbs", "C:/Art/Other.sbs"],
  });
  assert.deepEqual(
    dependencyStatus(links, [...inputs, { path: "Inputs/mask.png" }]).missing,
    [],
  );
  assert.deepEqual(dependencyStatus(links, []).missing, [
    "dependencies/Noise.sbs",
    "Inputs/mask.png",
  ]);
});
