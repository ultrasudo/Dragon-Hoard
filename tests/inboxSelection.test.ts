import assert from "node:assert/strict";
import { test } from "node:test";
import { planInbox, type Role } from "../src/inboxSelection";

function plan(names: string[], main = "", roles: Record<string, Role> = {}) {
  const files = names.map((name) => ({ name, size: 1, inboxToken: name }));
  const selection = planInbox(files, main, roles);
  return files.map((file) => {
    const role = selection.role(file);
    assert.ok(selection.options(file).includes(role));
    return role;
  });
}

test("every standalone file can be the main asset, including a loose texture or custom type", () => {
  const names = [
    "Track.flac",
    "sprite.PNG",
    "manual.pdf",
    "tools.unitypackage",
    "LICENSE",
    "file.custom",
    "font.woff",
    "only.uexp",
  ];
  for (const name of names) {
    assert.deepEqual(plan([name]), ["Main"]);
    assert.deepEqual(
      plan(names, name),
      names.map((n) => (n === name ? "Main" : "Skip")),
    );
  }
  assert.deepEqual(plan(names, "Track.flac", { "file.custom": "Format" }), [
    "Main",
    "Skip",
    "Skip",
    "Skip",
    "Skip",
    "Format",
    "Skip",
    "Skip",
  ]);
});

test("matching models and materials stay together without collecting unrelated downloads", () => {
  const names = [
    "Onion_low.glb",
    "Onion_gltf_mid.zip",
    "Onion_exr_raw.7z",
    "Onion_high.glb",
    "Onion.bin",
    "other.obj",
    "song.wav",
    "other.tga",
    "Onion.txt",
  ];
  assert.deepEqual(plan(names), [
    "Format",
    "Format",
    "Materials",
    "Main",
    "Materials",
    "Skip",
    "Skip",
    "Skip",
    "Skip",
  ]);
  assert.deepEqual(
    plan(names, "song.wav", { "other.tga": "Materials" }),
    names.map((n) => (n === "song.wav" ? "Main" : "Skip")),
  );
  assert.deepEqual(
    plan(["item_low.zip", "item_high.rar", "item_exr.7z", "unrelated.png"]),
    ["Main", "Format", "Materials", "Skip"],
  );
  assert.deepEqual(plan(["a", "b"], "", { a: "Skip", b: "Skip" }), [
    "Skip",
    "Skip",
  ]);
});

test("inbox groups small texture sets with their model", () => {
  assert.deepEqual(
    plan(["Loft.blend", "Loft_hdri_2k.exr", "Other_environment.hdr"]),
    ["Main", "Materials", "Skip"],
  );
  assert.deepEqual(
    plan([
      "Oak_high.glb",
      "Oak_128_albedo.png",
      "Oak_textures_256.zip",
      "Oak_normal_256x256.png",
      "Oak_1280.png",
      "Birch_128.png",
    ]),
    ["Main", "Materials", "Materials", "Materials", "Skip", "Skip"],
  );
});

test("Substance downloads group the source, archive and exported maps", () => {
  assert.deepEqual(
    plan([
      "Trim_basecolor.tiff",
      "Trim_UV.sbsar",
      "Trim.sbs",
      "Trim_roughness.exr",
      "Stone.sbs",
    ]),
    ["Materials", "Format", "Main", "Materials", "Skip"],
  );
  assert.deepEqual(plan(["Wall.SBSRAR", "Wall_normal.png"]), [
    "Main",
    "Materials",
  ]);
  assert.deepEqual(plan(["Wall.blend", "Wall.sbsar", "Wall.sbs"]), [
    "Main",
    "Materials",
    "Materials",
  ]);
});

test("loose Unreal import takes only the matching package payloads", () => {
  const names = ["A.uexp", "A.uasset", "B.uasset", "B.ubulk", "A.png"];
  assert.deepEqual(plan(names), ["Companion", "Main", "Skip", "Skip", "Skip"]);
  assert.deepEqual(plan(names, "B.uasset"), [
    "Skip",
    "Skip",
    "Main",
    "Companion",
    "Skip",
  ]);
});

test("a replaced main download never silently switches to another file", () => {
  const files = [
    { name: "Chair.glb", size: 10, inboxToken: "replacement" },
    { name: "Other.glb", size: 12, inboxToken: "other" },
    { name: "texture.png", size: 8, inboxToken: "texture" },
  ];
  const selection = planInbox(files, "previous", { texture: "Materials" });
  assert.equal(selection.primary, undefined);
  assert.deepEqual(files.map(selection.role), ["Skip", "Skip", "Skip"]);
  assert.ok(selection.options(files[0]).includes("Main"));
});

test("assigning materials locks the main download across polls and resets on an unrelated selection", () => {
  const [seat, bark, newArrival] = ["Seat.fbx", "Bark.bin", "New_high.glb"].map(
    (name) => ({ name, inboxToken: name, size: 1 }),
  );
  const initial = planInbox([seat, bark], "", {});
  const edited = initial.choose(bark, "Materials");
  const files = [seat, bark, newArrival];
  const refreshed = planInbox(files, edited.main, edited.roles);
  assert.deepEqual(files.map(refreshed.role), ["Main", "Materials", "Skip"]);
  const switched = refreshed.choose(newArrival, "Main");
  assert.deepEqual(
    files.map(planInbox(files, switched.main, switched.roles).role),
    ["Skip", "Skip", "Main"],
  );
});

test("matching diffusion masks are attached to a model in the download inbox", () => {
  assert.deepEqual(
    plan([
      "Wax.glb",
      "Wax_4K_diffusion.exr",
      "Wax_SSS_Color.tif",
      "Wax_SubSurface_Scattering_Weight.png",
      "Other_SSS.png",
    ]),
    ["Main", "Materials", "Materials", "Materials", "Skip"],
  );
});
