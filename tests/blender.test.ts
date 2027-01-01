import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { ImageMagick, initializeImageMagick } from "@imagemagick/magick-wasm";
import { Catalog } from "../src/catalog";
import { createApp } from "../src/http";
import { Library } from "../src/library";
import { shareRender, shareView } from "../src/sharedPreviews";

const name = "Test #1.BLEND";
const run = promisify(execFile);

async function findBlender(t: TestContext) {
  const blender = process.env.HOARD_BLENDER || "blender";
  try {
    await run(blender, ["--version"]);
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" &&
      !process.env.HOARD_BLENDER
    )
      return t.skip("Blender is not installed");
    throw error;
  }
  return blender;
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "hoard blend "));
  const library = await Library.open(root);
  const catalog = new Catalog();
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/api/blend?";
  const request = (
    path = name,
    id = library.id,
    authorization = "Bearer test",
    params = {},
    method = "GET",
  ) =>
    fetch(url + new URLSearchParams({ path, id, ...params }), {
      method,
      headers: { authorization, "X-Hoard-Library": id },
    });
  t.after(async () => {
    server.close();
    catalog.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, request, library, catalog };
}

test("saved covers and cache-only lookups never start Blender", async (t) => {
  const { root, request, catalog, library } = await fixture(t);
  await writeFile(join(root, name), "no render");
  const cached = () => request(name, library.id, undefined, { cached: "" });
  assert.equal((await cached()).status, 204);
  catalog.previews.add(
    library.id,
    { path: name },
    {
      thumb: Buffer.from("thumb"),
      image: Buffer.from("saved view"),
    },
  );
  assert.equal((await request()).status, 204);
  assert.equal((await cached()).status, 204);
  assert.equal((await request(name, "old", undefined, {}, "POST")).status, 409);
  assert.equal(
    (await request(name, library.id, "wrong", {}, "POST")).status,
    401,
  );
});

test("completed renders survive a restart and stay scoped to the library, scene and material quality", async (t) => {
  const { root, library } = await fixture(t);
  const db = join(root, "catalog.sqlite");
  const scene = "Formats/Tree.blend";
  const owner = "Tree.obj";
  const first = new Catalog(db);
  for (let i = 0; i < 10; i++) {
    first.previews.saveBlendFrame(library.id, owner, i ? i + ".blend" : scene, {
      quality: "High",
      image: Uint8Array.of(i),
      missing: 1,
      names: ["paint.png"],
    });
  }
  first.close();
  const reopened = new Catalog(db);
  t.after(() => reopened.close());
  const store = reopened.previews;
  const high = {
    quality: "High",
    image: Uint8Array.of(0),
    missing: 1,
    names: ["paint.png"],
  };
  assert.deepEqual(store.blendFrame(library.id, scene, "High"), high);
  assert.equal(store.blendFrame("other", scene, "High"), undefined);
  assert.equal(store.blendFrame(library.id, name, "High"), undefined);
  assert.deepEqual(store.blendFrame(library.id, scene, "Low"), high);
  const low = {
    quality: "Low",
    image: Uint8Array.of(11),
    missing: 0,
    names: [],
  };
  store.saveBlendFrame(library.id, owner, scene, low);
  assert.deepEqual(store.blendFrame(library.id, scene, "Low"), low);
  assert.deepEqual(store.blendFrame(library.id, scene, "High"), high);
  assert.deepEqual(store.blendFrame(library.id, scene, "Medium"), low);
  assert.deepEqual(store.ids(library.id, { path: owner }), []);
  reopened.forgetAsset(library.id, owner);
  assert.equal(store.blendFrame(library.id, scene, "Low"), undefined);
});

test("a second catalog reads the shared PNG with warnings, imports saved views once, and never starts Blender", async (t) => {
  const { root, request, library, catalog } = await fixture(t);
  const image = await readFile("docs/screenshots/update.png");
  await writeFile(join(root, name), "invalid scene");
  const frame = { image, quality: "", missing: 1, names: ["Moss.png"] };
  catalog.previews.saveBlendFrame(library.id, name, name, frame);
  assert.equal((await request()).headers.get("X-Hoard-Preview-Local"), null);
  const signal = new AbortController().signal;
  const view = await shareView(
    library,
    name,
    Buffer.from("saved view"),
    signal,
  );
  const second = new Catalog();
  t.after(() => second.close());
  for (let i = 0; i < 2; i++) {
    const data = await second.gallery(library, new URLSearchParams("refresh"));
    assert.deepEqual(
      data.assets.map((a) => a.path),
      [name],
    );
    assert.equal(data.assets[0].previews.length, 1);
    assert.equal(
      second.previews.imageSource(library.id, data.assets[0].previews[0]),
      view,
    );
    assert.match(data.assets[0].renderCover!, /render-Default\.png$/);
  }
  catalog.forgetAsset(library.id, name);
  const result = await request();
  assert.equal(result.headers.get("X-Hoard-Missing-Textures"), "1");
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), image);
  const next = await readFile("docs/screenshots/library.png");
  await shareRender(
    library,
    name,
    { ...frame, image: next, missing: 0, names: [] },
    true,
    signal,
  );
  assert.deepEqual(Buffer.from(await (await request()).arrayBuffer()), next);
  const sidecar = join(root, name + ".dragon-hoard-render-Default.png");
  await writeFile(sidecar, "artist file");
  await assert.rejects(shareRender(library, name, frame, true, signal));
  assert.equal(await readFile(sidecar, "utf8"), "artist file");
});

test("Blender previews require a current, authorized library and an existing blend file", async (t) => {
  const { root, request, library } = await fixture(t);
  await writeFile(join(root, name), "invalid scene");
  await writeFile(join(root, "Other.obj"), "mesh");
  const original = process.env.HOARD_BLENDER;
  process.env.HOARD_BLENDER = join(root, "missing blender");
  t.after(() => {
    if (original === undefined) delete process.env.HOARD_BLENDER;
    else process.env.HOARD_BLENDER = original;
  });
  assert.equal((await request(name, library.id, "wrong")).status, 401);
  assert.equal((await request(name, "wrong")).status, 409);
  assert.equal((await request("Other.obj")).status, 400);
  assert.equal((await request("../outside.blend")).status, 404);
  const missing = await request();
  assert.equal(missing.status, 503);
  assert.match(await missing.text(), /HOARD_BLENDER/);
});

test("Blender auto-framing fits tall and wide models without clipping", async (t) => {
  const blender = await findBlender(t);
  if (!blender) return;
  await run(blender, [
    "--background",
    "--factory-startup",
    "--disable-autoexec",
    "--python-exit-code",
    "1",
    "--python-expr",
    `
import bpy, runpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

frame_model = runpy.run_path("scripts/blend-preview.py")["frame_model"]
scene = bpy.context.scene
cube = scene.objects["Cube"]
for scale, portrait in [((1, 1, 5), True), ((6, 3, .2), False)]:
    bpy.data.objects.remove(scene.camera, do_unlink=True)
    cube.scale = scale
    cube.location = (4, -12, 7)
    bpy.context.view_layer.update()
    aspect = frame_model(scene)
    assert .5 <= aspect <= 2
    assert aspect < .8 if portrait else aspect > 1.25
    scene.render.resolution_x = round(960 * min(1, aspect))
    scene.render.resolution_y = round(960 * min(1, 1 / aspect))
    bpy.context.view_layer.update()
    corners = [world_to_camera_view(scene, scene.camera, cube.matrix_world @ Vector(point))
               for point in cube.bound_box]
    for axis in (0, 1):
        values = [corner[axis] for corner in corners]
        assert min(values) > .02 and max(values) < .98, values
        assert abs(min(values) + max(values) - 1) < .001, values
    edge = 1 if portrait else 0
    assert max(point[edge] for point in corners) > .94
`,
  ]);
});

test(
  "headless Blender uses the scene camera, frames camera-free assets and stores previews beside untouched originals",
  { timeout: 120000 },
  async (t) => {
    const { root, request } = await fixture(t);
    const blender = await findBlender(t);
    if (!blender) return;
    const original = join(root, name);
    const other = "No camera.blend";
    await run(blender, [
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--threads",
      "2",
      "--python-exit-code",
      "1",
      "--python-expr",
      `
import bpy, sys, runpy
scene = bpy.context.scene
scene.cycles.samples = 1
scene.view_layers[0].samples = 1
scene.cycles.use_denoising = False
scene.render.resolution_x = 400
scene.render.resolution_y = 800
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-2])
bpy.data.objects.remove(scene.camera, do_unlink=True)
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
runpy.run_path("scripts/blend-preview.py")["configure_sampling"](scene)
assert scene.view_layers[0].samples == 0
assert scene.cycles.use_adaptive_sampling
assert 0 < scene.cycles.time_limit < 90
if scene.cycles.use_denoising:
    assert scene.cycles.denoiser == "OPENIMAGEDENOISE"
    assert scene.cycles.samples >= 32
else:
    assert scene.cycles.samples >= 64
`,
      "--",
      original,
      join(root, other),
    ]);
    const before = await readFile(original);
    const render = async (path: string) => {
      const result = await request(path);
      if (!result.ok)
        assert.fail((await result.text()) || "HTTP " + result.status);
      assert.equal(result.headers.get("content-type"), "image/png");
      const data = Buffer.from(await result.arrayBuffer());
      assert.equal(data.toString("hex", 0, 8), "89504e470d0a1a0a");
      assert.ok(data.length > 5000);
      return [data.readUInt32BE(16), data.readUInt32BE(20)];
    };
    assert.deepEqual(await render(name), [480, 960]);
    assert.deepEqual(await render(other), [960, 960]);
    assert.deepEqual(await readFile(original), before);
    const outputs = [other, name].map(
      (path) => path + ".dragon-hoard-render-Default.png",
    );
    assert.deepEqual(
      (await readdir(root)).sort(),
      [other, name, ...outputs].sort(),
    );
    await writeFile(original, "invalid");
    assert.deepEqual(await render(name), [480, 960]);
    assert.equal(
      (await request(name, undefined, undefined, {}, "POST")).status,
      422,
    );
    assert.deepEqual(await render(name), [480, 960]);
  },
);

test(
  "moved Blender textures use the selected material set and missing textures never render magenta",
  { timeout: 120000 },
  async (t) => {
    const blender = await findBlender(t);
    if (!blender) return;
    const { root, request } = await fixture(t);
    const primary = "Tree.obj";
    const scene = "Formats/Tree.blend";
    const map = "Leaves/Paint.png";
    const paint = (quality: string) => join(root, "Materials", quality, map);
    await mkdir(join(root, "Formats"));
    for (const level of ["High", "Low"])
      await mkdir(join(root, "Materials", level, "Leaves"), {
        recursive: true,
      });
    await writeFile(join(root, primary), "tree");
    await writeFile(
      join(root, primary + ".dragon-hoard.json"),
      JSON.stringify({
        version: 1,
        tags: [],
        creator: "",
        source: "",
        license: "",
        files: {
          formats: ["Tree.blend"],
          previews: [],
          model: {
            variants: [
              { name: primary, quality: "Default", format: "OBJ" },
              { name: "Tree.blend", quality: "Default", format: "Blender" },
            ],
            materials: ["High", "Low"].map((quality) => ({
              quality,
              path: map,
            })),
          },
        },
      }),
    );
    const texture = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAEIAAAAhCAAAAABIXyLAAAAAOElEQVRIx2NgGAWjYBSMglEwEICREYRgFBZBqDCSLA2MGPUIVQETE9iNUAqLR5gIeoQKRgwXjwAAGn4AtaFeYLEAAAAASUVORK5CYII=",
      "base64",
    );
    await writeFile(paint("High"), texture);
    await run(blender, [
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--threads",
      "2",
      "--python-exit-code",
      "1",
      "--python-expr",
      `
import bpy, sys
tree = bpy.data.objects["Cube"].active_material.node_tree
tex = tree.nodes.new("ShaderNodeTexImage")
tex.image = bpy.data.images.load(sys.argv[-2])
tex.image.filepath = "//old/location/paint.png"
tree.links.new(tex.outputs["Color"], tree.nodes.get("Principled BSDF").inputs["Base Color"])
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
`,
      "--",
      paint("High"),
      join(root, scene),
    ]);
    const source = await readFile(join(root, scene));
    await initializeImageMagick(
      await readFile(
        new URL(import.meta.resolve("@imagemagick/magick-wasm/magick.wasm")),
      ),
    );
    const render = async (quality?: string, refresh = false) => {
      const result = await request(
        scene,
        undefined,
        undefined,
        quality ? { asset: primary, quality } : {},
        refresh ? "POST" : "GET",
      );
      if (!result.ok)
        assert.fail((await result.text()) || "HTTP " + result.status);
      const bytes = new Uint8Array(await result.arrayBuffer());
      const [r, g, b] = ImageMagick.read(bytes, (image) =>
        image.getPixels((p) =>
          p.toByteArray(
            Math.floor(image.width / 2),
            Math.floor(image.height / 2),
            1,
            1,
            "RGB",
          )!,
        ),
      );
      assert.ok(
        Math.max(r, g, b) - Math.min(r, g, b) < 15,
        "Expected neutral material, got " + [r, g, b],
      );
      return {
        missing: result.headers.get("X-Hoard-Missing-Textures"),
        names: decodeURIComponent(
          result.headers.get("X-Hoard-Missing-Names") ?? "",
        ),
        value: g,
      };
    };
    const unrelated = await request(scene, undefined, undefined, {
      asset: "Other.obj",
      quality: "High",
    });
    assert.equal(unrelated.status, 400);
    const high = await render("High");
    assert.equal(high.missing, null);
    assert.deepEqual(await render("Low"), high);
    const low = await render("Low", true);
    assert.equal(low.missing, "1");
    assert.deepEqual(JSON.parse(low.names), ["paint.png"]);
    assert.ok(
      low.value > high.value + 35,
      "The attached dark texture should replace the default shader color",
    );
    await writeFile(paint("Low"), texture);
    assert.deepEqual(await render("Low"), low);
    assert.deepEqual(await render("Low", true), high);
    assert.deepEqual(await render("Low"), high);
    // A loose scene can also regain a missing map without a new .blend save.
    assert.equal((await render(undefined, true)).missing, "1");
    await mkdir(join(root, "Formats", "Textures"));
    await writeFile(join(root, "Formats", "Textures", "paint.png"), texture);
    assert.equal((await render()).missing, "1");
    assert.deepEqual(await render(undefined, true), high);
    assert.deepEqual(await readFile(join(root, scene)), source);
  },
);

test(
  "Blender reconnects a renamed map and a differently sized EXR world on the same asset",
  { timeout: 120000 },
  async (t) => {
    const blender = await findBlender(t);
    if (!blender) return;
    const { root, request } = await fixture(t);
    const scene = "Tile.blend";
    const maps = [
      { quality: "2K", path: "Tile_2K_Roughness.exr" },
      { quality: "1K", path: "Studio_1K.exr" },
    ];
    for (const map of maps)
      await mkdir(join(root, "Materials", map.quality), { recursive: true });
    const setup = await run(blender, [
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--threads",
      "2",
      "--python-exit-code",
      "1",
      "--python-expr",
      `
import bpy, sys, shutil, os
source = os.path.join(bpy.utils.system_resource("DATAFILES"), "studiolights", "world", "studio.exr")
if not source or not os.path.isfile(source):
    print("Missing test studio")
else:
    scene = bpy.context.scene
    bpy.data.objects.remove(bpy.data.objects["Light"], do_unlink=True)
    tree = bpy.data.objects["Cube"].active_material.node_tree
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(source)
    tex.image.filepath = "//old/Tile_4K_Roughness.tiff"
    tree.links.new(tex.outputs["Color"], tree.nodes.get("Principled BSDF").inputs["Roughness"])
    world = scene.world.node_tree
    env = world.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(source)
    env.image.filepath = "//old/Studio.hdr"
    world.links.new(env.outputs["Color"], world.nodes.get("Background").inputs["Color"])
    for target in sys.argv[-2:]:
        shutil.copyfile(source, target)
    bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-3])
`,
      "--",
      join(root, scene),
      ...maps.map((m) => join(root, "Materials", m.quality, m.path)),
    ]);
    if (setup.stdout.includes("Missing test studio"))
      return t.skip("Blender studio fixture unavailable");
    await writeFile(
      join(root, scene + ".dragon-hoard.json"),
      JSON.stringify({
        version: 1,
        tags: [],
        creator: "",
        source: "",
        license: "",
        files: {
          formats: [],
          previews: [],
          model: {
            variants: [{ name: scene, quality: "Default", format: "Blender" }],
            materials: maps,
          },
        },
      }),
    );
    const response = await request(scene, undefined, undefined, {
      asset: scene,
      quality: "2K",
    });
    if (!response.ok) assert.fail(await response.text());
    await response.arrayBuffer();
    assert.equal(response.headers.get("X-Hoard-Missing-Textures"), null);
  },
);
