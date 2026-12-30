import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtemp, mkdir, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";
import { createApp } from "../src/http";
import { assetArt, coverId, previewUrl } from "../src/artwork";
import { maxVideoBytes } from "../src/limits";

// Only the container signatures are significant to the streaming API.
const boundary = 1024 * 1024;
const mp4 = Buffer.alloc(boundary + 25, 1);
mp4.write("ftypisom", 4);
mp4.write("crossing the boundary", boundary - 8);
const webm = Buffer.from("1a45dfa3847765626d", "hex");

async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "hoard-video-"));
  const root = join(tmp, "Assets");
  const filename = join(tmp, "catalog.sqlite");
  await mkdir(root);
  await writeFile(join(root, "Track.wav"), "");
  await writeFile(join(root, "Teaser.WEBM"), webm);
  await writeFile(join(root, "Broken.mp4"), "invalid");
  const library = await Library.open(root);
  const catalog = new Catalog(filename);
  const { entries } = await catalog.scan(library);
  const pack = catalog.packs.change(library.id, entries, {
    action: "save",
    folder: "",
    paths: [],
    name: "Demo",
  })!;
  const server = createApp(() => library, "Bearer test", catalog);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    server.close();
    catalog.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const { port } = address;
  function request(path: string, init: RequestInit = {}) {
    return fetch("http://127.0.0.1:" + port + path, {
      ...init,
      headers: {
        authorization: "Bearer test",
        "x-hoard-library": library.id,
        ...init.headers,
      },
    });
  }
  function parts() {
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      return db.prepare("SELECT count(*) AS n FROM preview_video_chunks").get()
        ?.n;
    } finally {
      db.close();
    }
  }
  return { catalog, library, root, filename, request, pack, parts, entries };
}

test("uploaded clips persist, support HEAD and byte seeks and never displace cover images", async (t) => {
  const { catalog, library, request, filename, parts } = await fixture(t);
  const target = { path: "Track.wav" };
  const add = (body: Buffer<ArrayBuffer>) =>
    request("/api/previews?action=add&path=Track.wav", {
      method: "POST",
      headers: { "Content-Type": "video/mp4" },
      body,
    });
  assert.equal((await add(Buffer.from("invalid"))).status, 400);
  const response = await add(mp4);
  assert.equal(response.status, 200);
  const [id] = await response.json();
  const url = previewUrl(id);
  assert.equal(parts(), 2);
  const head = await request(url, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), String(mp4.length));
  assert.equal(head.headers.get("content-type"), "video/mp4");
  assert.equal((await request(url + "&thumb")).status, 404);
  assert.throws(() => catalog.previews.video("other", id));
  assert.throws(() => catalog.previews.change(library.id, target, id, "cover"));
  for (const [range, start, end] of [
    ["bytes=1048570-1048590", boundary - 6, boundary + 14],
    ["bytes=-9", mp4.length - 9, mp4.length - 1],
  ] as const) {
    const res = await request(url, { headers: { range } });
    assert.equal(res.status, 206);
    assert.equal(
      res.headers.get("content-range"),
      `bytes ${start}-${end}/${mp4.length}`,
    );
    assert.deepEqual(
      Buffer.from(await res.arrayBuffer()),
      mp4.subarray(start, end + 1),
    );
  }
  const reopened = new Catalog(filename);
  try {
    const video = reopened.previews.video(library.id, id);
    assert.ok(video.parts);
    assert.deepEqual(Buffer.concat([...video.parts(0, mp4.length - 1)]), mp4);
  } finally {
    reopened.close();
  }
  const image = catalog.previews.add(library.id, target, {
    thumb: Buffer.from("thumb"),
    image: Buffer.from("image"),
  });
  const { assets } = await catalog.gallery(
    library,
    new URLSearchParams("kind=Audio"),
  );
  assert.equal(coverId(assets[0].previews), image);
  assert.equal(assetArt(assets[0]), previewUrl(image, true));
  catalog.previews.change(library.id, target, id, "remove");
  assert.equal((await request(url)).status, 404);
  assert.equal(parts(), 0);
});

test("library clips stay linked, can be hidden and are selected atomically", async (t) => {
  const { catalog, library, request, root, pack, parts } = await fixture(t);
  const path = "Teaser.WEBM";
  const pick = (paths: string[]) =>
    request("/api/previews?action=library&pack=" + pack, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths, hide: true }),
    });
  assert.equal((await pick([path, "Broken.mp4"])).status, 400);
  assert.equal(catalog.previews.hiddenPaths(library.id).size, 0);
  const [id] = await (await pick([path])).json();
  assert.equal((await pick([path])).status, 400);
  assert.equal(parts(), 0);
  const { assets, previewOnlyCount } = await catalog.gallery(
    library,
    new URLSearchParams({ artwork: "1", ownerPack: pack, q: "teaser" }),
  );
  assert.equal(previewOnlyCount, 1);
  assert.equal(assets[0].alreadyAdded, true);
  const res = await request(previewUrl(id), { headers: { range: "bytes=-4" } });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get("content-type"), "video/webm");
  assert.equal(await res.text(), "webm");
  await unlink(join(root, path));
  assert.equal((await request(previewUrl(id))).status, 404);
});

test("incomplete uploads and concurrent pack removal leave no orphaned parts", async (t) => {
  const { catalog, library, pack, parts, entries } = await fixture(t);
  const store = catalog.previews;
  const controller = new AbortController();
  async function* upload(remove = false) {
    yield mp4;
    assert.equal(parts(), 1); // The last partial block waits for EOF.
    assert.deepEqual(store.ids(library.id, { pack }), []);
    if (remove)
      catalog.packs.change(library.id, entries, { action: "delete", pack });
  }
  const add = (size: number, remove = false) =>
    store.addVideo(
      library.id,
      { pack },
      "video/mp4",
      upload(remove),
      size,
      controller.signal,
    );
  await assert.rejects(add(maxVideoBytes + 1), /Invalid video size/);
  await assert.rejects(add(mp4.length + 1), /Incomplete/);
  assert.equal(parts(), 0);
  await assert.rejects(add(mp4.length, true), /Pack no longer available/);
  assert.equal(parts(), 0);
});
