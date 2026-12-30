import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { directDownload } from "../src/directDownload";

test("direct downloads stream to the specified share, reject unsafe names and never replace files", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "hoard-direct-"));
  const payload = Buffer.alloc(1024 * 1024 + 17, 67);
  const controller = new AbortController();
  const server = createServer((req, res) => {
    if (
      req.url === "/scene.gltf" ||
      req.url === "/Scene.uproject" ||
      req.url === "/fail.zip"
    ) {
      res.setHeader("Content-Type", "application/json");
      return res.end('{"EngineAssociation":"5.5"}');
    }
    if (req.url === "/file.dae" || req.url === "/denied.fbx")
      res.setHeader("Content-Type", "application/xml");
    if (req.url === "/bad")
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="../moved.fbx"',
      );
    if (req.url === "/store") res.setHeader("Content-Type", "text/html");
    if (req.url === "/empty.glb") return res.end();
    if (req.url === "/signed?token=test")
      res.setHeader(
        "Content-Disposition",
        "attachment; filename*=UTF-8''Oak%20Low.glb",
      );
    if (req.url === "/stop.fbx") {
      res.write("not complete");
      setTimeout(() => controller.abort(), 60);
      return;
    }
    res.end(payload);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true });
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port;
  const get = (path: string) =>
    directDownload(folder, base + path, controller.signal);
  const extra = [
    "scene.gltf",
    "file.dae",
    "Loop.flac",
    "Assets.unitypackage",
    "model.xyzcustom",
  ];
  for (const name of extra) assert.equal(await get("/" + name), name);
  await assert.rejects(get("/denied.fbx"));
  assert.equal(await get("/Scene.uproject"), "Scene.uproject");
  await assert.rejects(get("/fail.zip"));
  assert.equal(await get("/signed?token=test"), "Oak Low.glb");
  assert.deepEqual(await readFile(join(folder, "Oak Low.glb")), payload);
  await writeFile(join(folder, "Oak.zip"), "old content");
  for (const path of [
    "/store",
    "/bad",
    "/empty.glb",
    "/Oak.zip",
    "/app.exe",
    "/stop.fbx",
  ])
    await assert.rejects(get(path), path);
  assert.equal(await readFile(join(folder, "Oak.zip"), "utf8"), "old content");
  assert.deepEqual(
    (await readdir(folder)).sort(),
    ["Oak Low.glb", "Oak.zip", "Scene.uproject", ...extra].sort(),
  );
});
