import { DatabaseSync } from "node:sqlite";
import { localCopies, transfer, type Transfer } from "../src/transfer";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { once } from "node:events";
import { renameSync } from "node:fs";
import {
  readFile,
  readdir,
  symlink,
  unlink,
  mkdir,
  mkdtemp,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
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
    await mkdir(join(root, ".placeholder"));
    const stub = await reader.gallery(
      reopened,
      new URLSearchParams("refresh=1"),
    );
    assert.equal(stub.drive?.online, false);
    assert.equal(stub.matched, 2);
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

test("single copies remain usable after an offline restart and free only the local file", async (t) => {
  const { catalog, library, root, away, cache, gallery } = await fixture(t);
  const path = "Scene/Rock.obj";
  const signal = new AbortController().signal;
  await gallery();
  await transfer(catalog, library, { kind: "asset", path }, signal, () => {});
  const local = await gallery("view=local");
  assert.equal(local.total, 1);
  assert.equal(local.assets[0].local, true);
  assert.equal(local.drive?.bytes, 4);
  const file = await library.mediaFile(path);
  assert.equal(file, join(library.drive!.copies.root, "Scene", "Rock.obj"));
  await rename(root, away);
  const offline = Library.network(root, cache);
  try {
    const request = await http(t, offline, catalog);
    const cached = await (await request("gallery?view=local")).json();
    assert.equal(cached.matched, 1);
    assert.equal(cached.drive.online, false);
    assert.equal(
      await (await request("file?path=Scene/Rock.obj")).text(),
      "mesh",
    );
    assert.equal((await request("file?path=Notes.md")).status, 404);
    await assert.rejects(
      transfer(catalog, offline, { kind: "free", path }, signal, () => {}),
      /Reconnect/,
    );
  } finally {
    offline.drive?.close();
  }
  await rename(away, root);
  await transfer(catalog, library, { kind: "free", path }, signal, () => {});
  await assert.rejects(readFile(file), { code: "ENOENT" });
  assert.equal(await readFile(join(root, path), "utf8"), "mesh");
  assert.equal((await gallery("view=local")).matched, 0);
});

test("pack copies respect membership, manual sync protects edits and whole-library copies include hidden media", async (t) => {
  const { catalog, library, root, gallery } = await fixture(t);
  const signal = new AbortController().signal;
  const path = "Scene/Rock.obj";
  await writeFile(join(root, "Poster.png"), "preview");
  await gallery();
  catalog.previews.visibility(library.id, ["Poster.png"], true);
  const { entries } = await catalog.scan(library);
  const pack = catalog.packs.change(library.id, entries, {
    action: "save",
    name: "Scene",
    folder: "Scene",
    paths: [],
  })!;
  const run = (action: Transfer) =>
    transfer(catalog, library, action, signal, () => {});
  assert.equal(await run({ kind: "pack", pack }), 1);
  assert.equal((await gallery("view=local")).total, 1);
  await writeFile(join(root, path), "updated mesh");
  assert.equal(await run({ kind: "sync" }), 1);
  const local = await library.mediaFile(path);
  assert.equal(await readFile(local, "utf8"), "updated mesh");
  assert.equal(await run({ kind: "all" }), 3);
  assert.equal((await gallery("view=local")).matched, 2);
  assert.equal((await gallery("view=preview-only")).assets[0].local, true);
  assert.equal((await gallery()).drive?.count, 3);
  await writeFile(local, "user changes");
  await writeFile(join(root, path), "another revision");
  await assert.rejects(run({ kind: "sync" }), /local copy has edits/);
  await assert.rejects(run({ kind: "free", path }), /local copy has edits/);
  assert.equal(await readFile(local, "utf8"), "user changes");
  assert.equal(await readFile(join(root, path), "utf8"), "another revision");
});

test("copying refuses unindexed paths, local symlinks and unrelated files, and cleans up aborted transfers", async (t) => {
  const { catalog, library, root, gallery } = await fixture(t);
  const files = library.drive!.copies;
  const path = "Notes.md";
  const controller = new AbortController();
  const run = (path: string) =>
    transfer(
      catalog,
      library,
      { kind: "asset", path },
      controller.signal,
      () => {},
    );
  await gallery();
  await assert.rejects(run("../Notes.md"), /Unknown asset/);
  await mkdir(files.root);
  await symlink(root, join(files.root, "Scene"), "junction");
  await assert.rejects(run("Scene/Rock.obj"), /must not be links/);
  const dest = join(files.root, path);
  await writeFile(dest, "untracked");
  await assert.rejects(run(path), /unrelated/);
  assert.equal(await readFile(dest, "utf8"), "untracked");
  await unlink(dest);
  await writeFile(join(root, path), Buffer.alloc(1024 * 1024));
  await assert.rejects(
    files.keep(path, join(root, path), controller.signal, () =>
      controller.abort(),
    ),
    { name: "AbortError" },
  );
  assert.deepEqual(await readdir(files.root), ["Scene"]);
  assert.equal(files.summary().count, 0);
});

test("sync leaves a file replaced during download alone, even when its bytes still match", async (t) => {
  const { library, root } = await fixture(t);
  const copies = library.drive!.copies;
  const path = "Notes.md";
  const source = join(root, path);
  const signal = new AbortController().signal;
  await copies.keep(path, source, signal, () => {});
  const local = (await copies.find(path))!;
  const replacement = join(copies.root, "replacement");
  await writeFile(replacement, "hello");
  await writeFile(source, "new revision");
  await assert.rejects(
    copies.keep(path, source, signal, () => renameSync(replacement, local)),
    /Local file changed/,
  );
  assert.equal(await readFile(local, "utf8"), "hello");
  assert.deepEqual(await readdir(copies.root), [path]);
  await copies.keep(path, source, signal, () => {});
  assert.equal(await readFile(local, "utf8"), "new revision");
});

test("a transfer invalidated by an asset edit cannot mark the local copy current again", async (t) => {
  const { library, root } = await fixture(t);
  const copies = library.drive!.copies;
  const path = "Notes.md";
  const source = join(root, path);
  const signal = new AbortController().signal;
  await copies.keep(path, source, signal, () => {});
  await writeFile(source, "new revision");
  await assert.rejects(
    copies.keep(path, source, signal, () => copies.invalidate([path])),
    /Offline copy changed/,
  );
  assert.equal(await copies.find(path), undefined);
  assert.equal(await readFile(join(copies.root, path), "utf8"), "hello");
  assert.deepEqual(await readdir(copies.root), [path]);
});

test("a mounted original replaced during transfer cannot publish an outdated offline copy", async (t) => {
  const { library, root } = await fixture(t);
  const copies = library.drive!.copies;
  const path = "Notes.md";
  const source = join(root, path);
  const replacement = join(root, "replacement");
  const signal = new AbortController().signal;
  await writeFile(replacement, "world");
  for (const file of [source, replacement])
    await utimes(file, 1700000000, 1700000000);
  await assert.rejects(
    copies.keep(path, source, signal, () => renameSync(replacement, source)),
    /original changed/,
  );
  assert.equal(await copies.find(path), undefined);
  assert.deepEqual(await readdir(copies.root), []);
  await copies.keep(path, source, signal, () => {});
  assert.equal(await readFile((await copies.find(path))!, "utf8"), "world");
});

test("an interrupted scan keeps the last complete index and leaves a reachable share usable", async (t) => {
  const { library, gallery } = await fixture(t);
  assert.equal((await gallery()).total, 2);
  const scan = library.scan.bind(library);
  t.mock.method(library, "scan", async () => {
    const partial = await scan();
    partial.entries = partial.entries.slice(0, 1);
    partial.skipped = 1;
    return partial;
  });
  const result = await gallery("refresh=1");
  assert.equal(result.total, 2);
  assert.equal(result.skipped, 1);
  assert.equal(result.drive?.online, true);
});

test("a rescan preserves previously cached thumbnails for offline access", async (t) => {
  const { library, gallery, cache, root, away } = await fixture(t);
  await writeFile(join(root, "Poster.png"), "");
  await gallery();
  const db = new DatabaseSync(join(cache, library.id, "network.sqlite"));
  const bytes = Buffer.from("cached");
  try {
    db.prepare("INSERT INTO thumbnails(path,data,scanned) VALUES(?,?,?)").run(
      "Poster.png",
      bytes,
      1,
    );
  } finally {
    db.close();
  }
  await gallery("refresh");
  await rename(root, away);
  const offline = await gallery("refresh");
  assert.equal(offline.drive?.online, false);
  const thumbnail = await library.drive!.thumbnail(
    library,
    "Poster.png",
    new AbortController().signal,
  );
  assert.deepEqual(Buffer.from(thumbnail), bytes);
});

test("a shared cover follows offline assets until its final owner is freed", async (t) => {
  const { root, library, catalog, gallery } = await fixture(t);
  const cover = "Scene/Rock.preview.png";
  await writeFile(join(root, cover), "artist-supplied cover");
  await writeFile(join(root, "Scene/Rock.fbx"), "alternate");
  const run = (kind: "asset" | "free", path: string) =>
    transfer(
      catalog,
      library,
      { kind, path },
      new AbortController().signal,
      () => {},
    );
  await gallery();
  assert.equal(await run("asset", "Scene/Rock.obj"), 2);
  assert.ok(library.drive!.copies.paths().has(cover));
  assert.equal((await gallery("view=local")).total, 1);
  await run("asset", "Scene/Rock.fbx");
  assert.equal(await run("free", "Scene/Rock.obj"), 1);
  assert.ok(library.drive!.copies.paths().has(cover));
  assert.equal(await run("free", "Scene/Rock.fbx"), 2);
  assert.equal(library.drive!.copies.paths().size, 0);
  assert.equal(
    await readFile(join(root, cover), "utf8"),
    "artist-supplied cover",
  );
});

test("interrupted Unreal copies report missing members and remain repairable", async (t) => {
  const { root, library, catalog, gallery } = await fixture(t);
  const path = "Scene/Chair.uasset",
    payload = "Scene/Chair.uexp";
  await writeFile(join(root, path), "package");
  await writeFile(join(root, payload), "payload");
  await gallery();
  const signal = new AbortController().signal;
  const copies = library.drive!.copies;
  await copies.keep(path, join(root, path), signal, () => {});
  const local = async () => (await gallery("view=local")).assets[0];
  assert.deepEqual((await local()).partialCopy, {
    count: 1,
    total: 2,
    first: path,
    missingUnreal: true,
  });
  await transfer(catalog, library, { kind: "asset", path }, signal, () => {});
  assert.equal((await local()).partialCopy, undefined);
  await unlink(join(copies.root, path));
  assert.equal(await copies.find(path), undefined);
  assert.equal((await local()).partialCopy?.first, payload);
  assert.equal(
    await transfer(catalog, library, { kind: "free", path }, signal, () => {}),
    1,
  );
  assert.equal((await gallery("view=local")).total, 0);
});

test("freeing an asset checks every original and edited companion before removing any local file", async (t) => {
  const { root, library, catalog, gallery } = await fixture(t);
  const path = "Scene/Table.uasset",
    payload = "Scene/Table.uexp";
  await writeFile(join(root, path), "table");
  await writeFile(join(root, payload), "details");
  await gallery();
  const run = (kind: "asset" | "free") =>
    transfer(
      catalog,
      library,
      { kind, path },
      new AbortController().signal,
      () => {},
    );
  await run("asset");
  const copies = library.drive!.copies;
  const primary = join(copies.root, path);
  const companion = join(copies.root, payload);

  await writeFile(companion, "changed");
  await assert.rejects(run("free"), /Table\.uexp.*local copy has edits/);
  assert.equal(await readFile(primary, "utf8"), "table");
  assert.equal(await readFile(companion, "utf8"), "changed");
  assert.equal(copies.paths().size, 2);

  await writeFile(companion, "details");
  await unlink(join(root, payload));
  await assert.rejects(run("free"), /Table\.uexp/);
  assert.equal(await readFile(primary, "utf8"), "table");
  assert.equal(await readFile(companion, "utf8"), "details");
  assert.equal(copies.paths().size, 2);

  await writeFile(join(root, payload), "details");
  assert.equal(await run("free"), 2);
  assert.equal(copies.paths().size, 0);
});

test("an edit made after the offline checksum was checked is never removed", async (t) => {
  const { root, library, catalog, gallery } = await fixture(t);
  const path = "Notes.md";
  const signal = new AbortController().signal;
  const copies = library.drive!.copies;
  await gallery();
  await transfer(catalog, library, { kind: "asset", path }, signal, () => {});
  const remove = await copies.prepareRemoval(path, signal);
  assert.ok(remove);
  const local = join(copies.root, path);
  await rename(local, local + ".old");
  await writeFile(local, "edits");
  await assert.rejects(remove());
  assert.equal(await readFile(local, "utf8"), "edits");
  assert.equal(await readFile(join(root, path), "utf8"), "hello");
  assert.ok(copies.paths().has(path));
});

test("remove one local Unreal file without touching the rest of the project or the originals", async (t) => {
  const { root, library, catalog, gallery } = await fixture(t);
  const path = "Forest/Forest.uproject";
  const mesh = "Forest/Content/Meshes/Oak.uasset";
  const payload = "Forest/Content/Meshes/Oak.uexp";
  await mkdir(join(root, "Forest/Content/Meshes"), { recursive: true });
  for (const file of [path, mesh, payload])
    await writeFile(join(root, file), file);
  const run = (action: Transfer) =>
    transfer(catalog, library, action, new AbortController().signal, () => {});
  const free = (file: string) => run({ kind: "free-file", path, file });
  const copies = library.drive!.copies;
  await run({ kind: "asset", path });
  await run({ kind: "asset", path: "Notes.md" });
  assert.deepEqual(
    new Set(await localCopies(catalog, library, path)),
    new Set([path, mesh, payload]),
  );
  await assert.rejects(free("Notes.md"), /from this asset/);
  await assert.rejects(free("../Notes.md"), /from this asset/);
  await assert.rejects(free(""), /from this asset/);
  assert.equal(await free(mesh), 1);
  assert.equal(await readFile(join(root, mesh), "utf8"), mesh);
  assert.equal(await copies.find(mesh), undefined);
  assert.deepEqual(copies.paths(), new Set([path, payload, "Notes.md"]));
  await assert.rejects(free(mesh), /from this asset/);
  const project = (await gallery("view=local")).assets.find(
    (a) => a.path === path,
  );
  assert.equal(project?.partialCopy?.count, 2);
  assert.equal(project?.partialCopy?.missingUnreal, true);
  await run({ kind: "sync" });
  assert.equal(await copies.find(mesh), undefined);
  await run({ kind: "asset", path });
  assert.ok(await copies.find(mesh));
  await writeFile(join(copies.root, mesh), "my work");
  await assert.rejects(free(mesh), /local copy has edits/);
  assert.equal(await readFile(join(copies.root, mesh), "utf8"), "my work");
  await unlink(join(root, payload));
  await assert.rejects(free(payload), /Oak.uexp/);
  assert.ok(await copies.find(payload));
});

test("releasing just the main package marks the local Unreal group incomplete", async (t) => {
  const { root, library, catalog, gallery } = await fixture(t);
  const path = "Scene/Chair.uasset";
  const other = "Scene/Chair.ubulk";
  for (const file of [path, other]) await writeFile(join(root, file), file);
  const run = (action: Transfer) =>
    transfer(catalog, library, action, new AbortController().signal, () => {});
  await run({ kind: "asset", path });
  assert.equal(await run({ kind: "free-file", path, file: path }), 1);
  const [asset] = (await gallery("view=local")).assets;
  assert.equal(asset.partialCopy?.first, other);
  assert.equal(asset.partialCopy?.missingUnreal, true);
  assert.equal(await run({ kind: "free-file", path, file: other }), 1);
  assert.equal((await gallery("view=local")).matched, 0);
});

test("package inspection lists only project members and can use offline files", async (t) => {
  const { root, away, library, catalog, gallery } = await fixture(t);
  const project = "Scene/Oak.uproject";
  const mesh = "Scene/Content/Trees/SM_Oak.uasset";
  const level = "Scene/Content/Forest.umap";
  await mkdir(join(root, "Scene/Content/Trees"), { recursive: true });
  for (const path of [project, mesh, level, "Scene/Content/Trees/SM_Oak.uexp"])
    await writeFile(join(root, path), "stub");
  const get = await http(t, library, catalog);
  const url = (path: string) =>
    "unreal-type?" + new URLSearchParams({ library: library.id, path });
  assert.equal(
    (await get("unreal-type?path=" + mesh + "&library=stale")).status,
    409,
  );
  assert.equal((await get(url("Notes.md"))).status, 404);
  assert.equal((await get(url("../escaped.uasset"))).status, 404);
  const listed = await (await get(url(project))).json();
  assert.deepEqual(new Set(listed.paths), new Set([mesh, level]));
  assert.deepEqual(await (await get(url(project) + "&q=oak.uasset")).json(), {
    matched: 1,
    paths: [mesh],
  });
  assert.equal((await (await get(url(mesh))).json()).source, "filename");
  assert.equal((await (await get(url(level))).json()).label, "Level");
  assert.equal(library.drive!.copies.paths().size, 0);
  await transfer(
    catalog,
    library,
    { kind: "asset", path: project },
    new AbortController().signal,
    () => {},
  );
  await rename(root, away);
  await gallery("refresh=1");
  assert.equal((await (await get(url(mesh))).json()).label, "Static Mesh");
});
