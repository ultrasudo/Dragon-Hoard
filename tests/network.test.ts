import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { once } from "node:events";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";
import { createApp } from "../src/http";

async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "hoard-drive-"));
  const root = join(tmp, "Mounted");
  const away = join(tmp, "Unmounted");
  const cache = join(tmp, "Cache");
  const filename = join(tmp, "catalog.sqlite");
  await mkdir(join(root, "Scene"), { recursive: true });
  await writeFile(join(root, "Scene", "Rock.obj"), "mesh");
  await writeFile(join(root, "Notes.md"), "hello");
  const library = Library.network(root, cache);
  const catalog = new Catalog(filename);
  const gallery = (query = "") =>
    catalog.gallery(library, new URLSearchParams(query));
  t.after(async () => {
    catalog.close();
    library.drive?.close();
    await rm(tmp, { recursive: true, force: true });
  });
  return { root, away, cache, library, catalog, filename, gallery };
}

async function http(t: TestContext, library: Library, catalog: Catalog) {
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  return (url: string, init: RequestInit = {}) =>
    fetch(base + url, {
      ...init,
      headers: {
        authorization: "Bearer test",
        "x-hoard-library": library.id,
        ...init.headers,
      },
    });
}

test("mounted libraries reuse their existing metadata and keep a searchable index across offline restarts", async (t) => {
  const { root, away, library, catalog, filename, cache, gallery } =
    await fixture(t);
  const local = await Library.open(root);
  assert.equal(library.id, local.id);
  assert.throws(() => Library.network(root, join(root, "cache")));
  const path = "Scene/Rock.obj";
  await catalog.metadata.save(local, path, {
    id: local.id,
    source: "workshop",
    creator: "Studio",
    revision: 0,
  });
  assert.equal((await gallery()).drive?.online, true);
  await rename(root, away);
  const reopened = Library.network(root, cache);
  const reader = new Catalog(filename);
  try {
    const offline = await reader.gallery(
      reopened,
      new URLSearchParams("q=studio"),
    );
    assert.equal(offline.drive?.online, false);
    assert.equal(offline.total, 2);
    assert.equal(offline.assets[0].path, path);
    assert.equal(offline.assets[0].details.storage, "synced");
    await mkdir(root);
    const empty = await reader.gallery(
      reopened,
      new URLSearchParams("refresh=1"),
    );
    assert.equal(empty.drive?.online, false);
    assert.equal(empty.matched, 2);
    await rm(root, { recursive: true });
    await rename(away, root);
    await writeFile(join(root, "Tree.fbx"), "tree");
    const online = await reader.gallery(
      reopened,
      new URLSearchParams("refresh=1"),
    );
    assert.equal(online.drive?.online, true);
    assert.equal(online.total, 3);
  } finally {
    reader.close();
    reopened.drive?.close();
  }
});

test("disconnected shares allow cached browsing and reject writes until reconnected", async (t) => {
  const { catalog, library, root, away } = await fixture(t);
  const request = await http(t, library, catalog);
  assert.equal((await (await request("gallery")).json()).total, 2);
  await rename(root, away);
  assert.equal((await (await request("drive/status")).json()).online, false);
  assert.equal((await request("file?path=Notes.md")).status, 404);
  const post = { method: "POST", body: "asset" };
  assert.equal((await request("import?name=Solo.fbx", post)).status, 503);
  assert.equal((await (await request("gallery?refresh")).json()).total, 2);
  await rename(away, root);
  assert.equal(
    (await (await request("gallery?refresh")).json()).drive.online,
    true,
  );
  assert.equal((await request("import?name=Solo.fbx", post)).status, 201);
  assert.equal((await (await request("gallery")).json()).total, 3);
});
