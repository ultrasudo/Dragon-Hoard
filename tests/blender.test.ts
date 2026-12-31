import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { Catalog } from "../src/catalog";
import { createApp } from "../src/http";
import { Library } from "../src/library";

const name = "Test #1.BLEND";
const run = promisify(execFile);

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
  ) =>
    fetch(url + new URLSearchParams({ path, id }), {
      headers: { authorization },
    });
  t.after(async () => {
    server.close();
    catalog.close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, request, library };
}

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

test(
  "headless Blender uses the scene camera, frames camera-free assets and leaves the library untouched",
  { timeout: 120000 },
  async (t) => {
    const { root, request } = await fixture(t);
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
import bpy, sys
scene = bpy.context.scene
scene.render.resolution_x = 400
scene.render.resolution_y = 800
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-2])
bpy.data.objects.remove(scene.camera, do_unlink=True)
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[-1])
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
    assert.deepEqual((await readdir(root)).sort(), [other, name]);
    await writeFile(original, "invalid");
    assert.equal((await request()).status, 422);
  },
);
