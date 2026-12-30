import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  mkdir,
  mkdtemp,
  rm,
  writeFile,
  readdir,
  rename,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";

async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "hoard-packs-"));
  const root = join(tmp, "Assets");
  const db = join(tmp, "catalog.db");
  await mkdir(join(root, "Forest", "Birds"), { recursive: true });
  for (const path of [
    "Forest/COVER.JPG",
    "Forest/folder.png",
    "Forest/Wind.wav",
    "Forest/Birds/Song.ogg",
    "Forest/Birds/Note.mp3",
    "Forest/Birds/Note.preview.jpg",
    "Loose.wav",
  ])
    await writeFile(join(root, path), "");
  const library = await Library.open(root);
  const catalog = new Catalog(db);
  t.after(async () => {
    catalog.close();
    await rm(tmp, { recursive: true, force: true });
  });
  const { entries } = await catalog.scan(library);
  const change = (body: Record<string, unknown>) =>
    catalog.packs.change(library.id, entries, body);
  const gallery = (args: Record<string, string> = {}) =>
    catalog.gallery(library, new URLSearchParams(args));
  return { root, db, library, catalog, change, gallery };
}

test("folder packs use existing covers and include nested, newly added files on refresh", async (t) => {
  const { root, change, gallery } = await fixture(t);
  const pack = change({
    action: "save",
    name: "Outdoor SFX",
    folder: "Forest",
    paths: [],
  })!;
  const result = await gallery({ pack, kind: "Audio" });
  assert.equal(result.packs[0].count, 5);
  assert.equal(result.packs[0].cover, "Forest/COVER.JPG");
  assert.equal(result.matched, 3);
  assert.ok(result.assets.every((a) => a.packId === pack));
  assert.equal((await gallery({ q: "Outdoor SFX" })).matched, 5);
  await writeFile(join(root, "Forest", "Birds", "new.wav"), "");
  const refreshed = await gallery({ pack, refresh: "1" });
  assert.equal(refreshed.total, 6);
  const nested = change({
    action: "save",
    name: "Birds",
    folder: "Forest/Birds",
    paths: [],
  })!;
  assert.equal((await gallery({ pack })).total, 3);
  assert.equal((await gallery({ pack: nested })).total, 3);
  change({ action: "delete", pack: nested });
  assert.equal((await gallery({ pack })).total, 6);
});

test("custom packs are persistent, isolated and leave originals in place on removal", async (t) => {
  const { root, change, gallery, library, db } = await fixture(t);
  const before = await readdir(root, { recursive: true });
  const pack = change({
    action: "save",
    name: "Wind",
    folder: null,
    paths: ["Loose.wav", "Forest/Wind.wav"],
  })!;
  assert.throws(() =>
    change({ action: "save", name: "wind", folder: null, paths: [] }),
  );
  assert.throws(() =>
    change({
      action: "save",
      name: "More",
      folder: null,
      paths: ["Loose.wav"],
    }),
  );
  assert.throws(() =>
    change({ action: "save", name: "More", folder: null, paths: ["../file"] }),
  );
  assert.throws(() =>
    change({ action: "save", name: "More", folder: "../", paths: [] }),
  );
  const reopened = new Catalog(db);
  try {
    const result = await reopened.gallery(
      library,
      new URLSearchParams({ pack }),
    );
    assert.equal(result.packs.length, 1);
    assert.equal(result.assets.length, 2);
    assert.deepEqual(
      (
        await reopened.gallery(
          await Library.open(join(root, "Forest")),
          new URLSearchParams(),
        )
      ).packs,
      [],
    );
  } finally {
    reopened.close();
  }
  change({
    action: "save",
    pack,
    name: "Effects",
    folder: null,
    paths: ["Loose.wav"],
  });
  assert.equal((await gallery({ pack })).matched, 1);
  change({ action: "delete", pack });
  assert.equal((await gallery()).packs.length, 0);
  assert.deepEqual(await readdir(root, { recursive: true }), before);
});

import { assetArt, packArt } from "../src/artwork";
test("audio inherits the pack cover and restores it when its override is removed", async (t) => {
  const { catalog, library, change, gallery, db } = await fixture(t);
  const id = library.id;
  const pack = change({
    action: "save",
    name: "Forest",
    folder: "Forest",
    paths: [],
  })!;
  const song = { path: "Forest/Birds/Song.ogg" };
  const bytes = { thumb: Buffer.from("thumb"), image: Buffer.from("preview") };
  const art = async (path = song.path) => {
    const { assets, packs } = await gallery();
    return assetArt(
      assets.find((a) => a.path === path)!,
      packs[0],
    );
  };
  assert.match((await art())!, /COVER.JPG/);
  catalog.previews.add(id, { pack }, bytes);
  catalog.previews.add(id, { pack }, bytes);
  const [first, second] = catalog.previews.ids(id, { pack });
  assert.equal(await art(), packArt((await gallery()).packs[0]));
  assert.ok((await art())!.includes(first));
  assert.match((await art("Forest/Birds/Note.mp3"))!, /Note.preview.jpg/);
  catalog.previews.change(id, { pack }, second, "cover");
  assert.ok((await art())!.includes(second));
  catalog.previews.add(id, song, bytes);
  const [override] = catalog.previews.ids(id, song);
  assert.ok((await art())!.includes(override));
  assert.equal(catalog.previews.read("other", override, true), undefined);
  assert.throws(() => catalog.previews.change(id, song, second, "remove"));
  const other = new Catalog(db);
  try {
    assert.deepEqual(other.previews.ids(id, { pack }), [second, first]);
    assert.deepEqual(other.previews.ids(id, song), [override]);
  } finally {
    other.close();
  }
  catalog.previews.change(id, song, override, "remove");
  assert.ok((await art())!.includes(second));
  catalog.previews.change(id, { pack }, second, "remove");
  assert.ok((await art())!.includes(first));
  change({ action: "delete", pack });
  assert.equal(catalog.previews.read(id, first, true), undefined);
  assert.equal(await art(), undefined);
});

test("pack and preview routes enforce authentication, library scope and image constraints", async (t) => {
  const { catalog, library } = await fixture(t);
  const { createApp } = await import("../src/http");
  const server = createApp(() => library, "Bearer test", catalog);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port + "/api/";
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
  };
  const body = JSON.stringify({
    id: library.id,
    action: "save",
    name: "Sounds",
    folder: "Forest",
    paths: [],
  });
  const method = "POST";
  assert.equal((await fetch(base + "packs", { method, body })).status, 401);
  const response = await fetch(base + "packs", {
    method,
    body,
    headers: { ...headers, "content-type": "application/json" },
  });
  assert.equal(response.status, 200);
  const { pack } = await response.json();
  const url = base + "previews?action=add&pack=" + pack;
  assert.equal((await fetch(url, { method })).status, 401);
  assert.equal(
    (
      await fetch(url, {
        method,
        headers: { ...headers, "x-hoard-library": "other" },
      })
    ).status,
    409,
  );
  assert.equal(
    (await fetch(url, { method, headers, body: "opaque" })).status,
    415,
  );
  assert.equal(
    (
      await fetch(url, {
        method,
        headers: { ...headers, "content-type": "image/png" },
        body: "invalid",
      })
    ).status,
    400,
  );
  assert.equal(
    (await fetch(url + "&source=..%2Foutside.png", { method, headers })).status,
    400,
  );
  const pick = async (paths: string[]) =>
    fetch(base + "previews?action=library&pack=" + pack, {
      method,
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ paths, hide: true }),
    });
  assert.equal((await pick([])).status, 400);
  assert.equal(
    (await pick(["Forest/COVER.JPG", "Forest/COVER.JPG"])).status,
    400,
  );
  assert.equal((await pick(["Loose.wav"])).status, 415);
  assert.equal((await pick(["../outside.png"])).status, 400);
  assert.equal(
    (await pick(["Forest/COVER.JPG", "Forest/folder.png"])).status,
    400,
  );
  assert.equal(catalog.previews.hiddenPaths(library.id).size, 0);
  const images = await (
    await fetch(base + "gallery?artwork=1", { headers })
  ).json();
  assert.deepEqual(
    images.assets.map((a: { path: string }) => a.path),
    ["Forest/COVER.JPG", "Forest/folder.png"],
  );
  assert.deepEqual(catalog.previews.ids(library.id, { pack }), []);
});

test("preview-only images remain available for artwork and automatic covers, outside gallery counts", async (t) => {
  const { root, db, library, catalog, change, gallery } = await fixture(t);
  const pack = change({
    action: "save",
    name: "Forest",
    folder: "Forest",
    paths: [],
  })!;
  const path = "Forest/COVER.JPG";
  const original = await readdir(root, { recursive: true });
  await catalog.change(library, path, {
    id: library.id,
    tag: "art",
    action: "add",
  });
  catalog.previews.visibility(library.id, [path], true);
  const all = await gallery();
  assert.equal(all.total, 5);
  assert.equal(all.previewOnlyCount, 1);
  assert.deepEqual(all.tags, []);
  assert.equal(new Map(all.kinds).get("Images"), 1);
  assert.equal((await gallery({ q: "cover" })).matched, 0);
  assert.equal((await gallery({ pack })).total, 4);
  assert.equal(all.packs[0].count, 4);
  assert.equal(all.packs[0].cover, path);
  const picker = await gallery({ artwork: "1" });
  assert.equal(picker.matched, 2);
  assert.ok(picker.assets.find((a) => a.path === path)?.previewOnly);
  const reopened = new Catalog(db);
  try {
    const hidden = await reopened.gallery(
      library,
      new URLSearchParams({ view: "preview-only" }),
    );
    assert.deepEqual(
      hidden.assets.map((a) => a.path),
      [path],
    );
    reopened.previews.visibility(library.id, [path], false);
  } finally {
    reopened.close();
  }
  assert.deepEqual((await gallery()).tags, [["art", 1]]);
  assert.equal((await gallery()).total, 6);
  assert.deepEqual(await readdir(root, { recursive: true }), original);
});

test("adding multiple sources preserves order, prevents duplicates and rolls back on failure", async (t) => {
  const { catalog, library, change, gallery } = await fixture(t);
  const target = {
    pack: change({
      action: "save",
      name: "Forest",
      folder: "Forest",
      paths: [],
    })!,
  };
  const store = catalog.previews;
  const [a, b] = ["Forest/folder.png", "Forest/COVER.JPG"];
  const bytes = { thumb: Buffer.from("thumb"), image: Buffer.from("preview") };
  const images = new Map([
    [a, bytes],
    [b, bytes],
  ]);
  store.addFromLibrary(library.id, target, images, true);
  const ids = store.ids(library.id, target);
  assert.equal(ids.length, 2);
  assert.equal((await gallery()).previewOnlyCount, 2);
  const picker = await gallery({ artwork: "1", ownerPack: target.pack });
  assert.ok(picker.assets.every((asset) => asset.alreadyAdded));
  assert.equal((await gallery({ view: "preview-only" })).matched, 2);
  store.change(library.id, target, ids[0], "remove");
  store.visibility(library.id, [a], false);
  assert.deepEqual([...store.sources(library.id, target)], [b]);
  assert.throws(() => store.addFromLibrary(library.id, target, images, true));
  assert.deepEqual(store.ids(library.id, target), [ids[1]]);
  assert.deepEqual([...store.hiddenPaths(library.id)], [b]);
  change({ pack: target.pack, action: "delete" });
  assert.equal(store.sources(library.id, target).size, 0);
  assert.deepEqual([...store.hiddenPaths(library.id)], [b]);
});

test("visibility requires the correct library and validates every source before writing", async (t) => {
  const { catalog, library, gallery } = await fixture(t);
  const { createApp } = await import("../src/http");
  const server = createApp(() => library, "Bearer test", catalog);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url =
    "http://127.0.0.1:" + address.port + "/api/previews?action=visibility";
  const call = async (paths: string[], hide = true, id = library.id) =>
    (
      await fetch(url, {
        method: "POST",
        headers: {
          authorization: "Bearer test",
          "x-hoard-library": id,
          "content-type": "application/json",
        },
        body: JSON.stringify({ paths, hide }),
      })
    ).status;
  const path = "Forest/folder.png";
  assert.equal(await call([path], true, "other"), 409);
  assert.equal(await call([path, "Loose.wav"]), 400);
  assert.equal(await call([path, "../other.png"]), 400);
  assert.equal((await gallery()).previewOnlyCount, 0);
  const batch = [path, "Forest/COVER.JPG"];
  assert.equal(await call(batch), 204);
  assert.equal((await gallery()).previewOnlyCount, 2);
  assert.equal(await call(batch, false), 204);
  assert.equal((await gallery()).previewOnlyCount, 0);
});

test("hidden custom members keep their pack and are reusable on other files", async (t) => {
  const { catalog, library, change, gallery } = await fixture(t);
  const path = "Forest/COVER.JPG";
  const audio = "Loose.wav";
  const pack = change({
    action: "save",
    name: "Effects",
    folder: null,
    paths: [path, audio],
  })!;
  const bytes = { thumb: Buffer.from("thumb"), image: Buffer.from("preview") };
  const images = new Map([[path, bytes]]);
  const store = catalog.previews;
  store.addFromLibrary(library.id, { pack }, images, true);
  const picked = await gallery({ pack, artwork: "1", ownerFile: audio });
  assert.equal(picked.matched, 1);
  assert.equal(picked.assets[0].path, path);
  assert.equal(picked.assets[0].alreadyAdded, false);
  assert.equal(picked.assets[0].previewOnly, true);
  assert.equal(picked.packs[0].count, 1);
  store.addFromLibrary(library.id, { path: audio }, images, false);
  assert.equal((await gallery({ pack })).total, 1);
  assert.equal(store.hiddenPaths("another library").size, 0);
  store.visibility(library.id, [path], false);
  assert.equal((await gallery({ pack })).total, 2);
  assert.equal(store.ids(library.id, { path: audio }).length, 1);
  assert.equal(store.ids(library.id, { pack }).length, 1);
});

test("packs and files each keep 100 ordered previews across catalog reloads", async (t) => {
  const { library, db, catalog, change, gallery } = await fixture(t);
  const pack = change({
    action: "save",
    name: "Forest",
    folder: "Forest",
    paths: [],
  })!;
  const { id } = library;
  const store = catalog.previews;
  const file = { path: "Forest/Wind.wav" };
  const bytes = { thumb: Buffer.from("thumb"), image: Buffer.from("preview") };
  const images = new Map(
    Array.from(
      { length: 100 },
      (_, i) => ["art/" + i + ".png", bytes] as const,
    ),
  );
  store.addFromLibrary(id, { pack }, images, false);
  const packIds = store.ids(id, { pack });
  assert.equal(packIds.length, 100);
  const fileIds = Array.from({ length: 100 }, () => store.add(id, file, bytes));
  assert.throws(() => store.add(id, { pack }, bytes), /Too many previews/);
  assert.throws(
    () => store.addFromLibrary(id, file, new Map([["extra.png", bytes]]), true),
    /Too many previews/,
  );
  assert.equal(store.hiddenPaths(id).size, 0);
  const result = await gallery({ pack });
  assert.deepEqual(result.packs[0].previews, packIds);
  assert.deepEqual(
    result.assets.find((a) => a.path === file.path)?.previews,
    fileIds,
  );
  store.change(id, { pack }, packIds[99], "cover");
  const reopened = new Catalog(db);
  try {
    assert.deepEqual(reopened.previews.ids(id, { pack }), [
      packIds[99],
      ...packIds.slice(0, 99),
    ]);
    assert.deepEqual(reopened.previews.ids(id, file), fileIds);
    reopened.previews.change(id, file, fileIds[99], "remove");
    const replacement = reopened.previews.add(id, file, bytes);
    assert.equal(reopened.previews.ids(id, file)[99], replacement);
  } finally {
    reopened.close();
  }
});

test("custom packs allow retaining or removing missing members but reject new unknown paths", async (t) => {
  const { root, library, catalog, change, gallery } = await fixture(t);
  const original = "Forest/Wind.wav";
  const replacement = "Forest/Breeze.wav";
  const paths = [original, "Loose.wav"];
  const pack = change({ action: "save", name: "Storm", folder: null, paths })!;
  await rename(join(root, original), join(root, replacement));
  const { entries } = await catalog.scan(library, true);
  const options = () => catalog.packs.options(library.id, entries, pack);
  assert.deepEqual(options().missing, [original]);
  const edit = (members: string[]) =>
    catalog.packs.change(library.id, entries, {
      action: "save",
      pack,
      folder: null,
      name: "Wind",
      paths: members,
    });
  edit(options().paths);
  const renamed = await gallery({ pack });
  assert.equal(renamed.packs[0].name, "Wind");
  assert.equal(renamed.matched, 1);
  assert.throws(() => edit([...paths, "absent.wav"]), /missing/);
  edit(["Loose.wav", replacement]);
  assert.deepEqual(options().missing, []);
  assert.equal((await gallery({ pack })).matched, 2);
  assert.throws(() => edit(paths), /missing/);
});

test("filtered searches and counts stay current across local edits, a second writer and refresh", async (t) => {
  const { library, catalog, db, root, change, gallery } = await fixture(t);
  const writer = new Catalog(db);
  t.after(() => writer.close());
  const { id } = library;
  const pack = change({
    action: "save",
    name: "Forest [FX]",
    folder: "Forest",
    paths: [],
  })!;
  const path = "Forest/Wind.wav";
  const cover = "Forest/COVER.JPG";
  const filter = { pack, kind: "Audio", q: "[fx]" };
  const first = await gallery(filter);
  assert.equal(first.matched, 3);
  assert.equal(first.total, 5);
  assert.deepEqual(first.kinds, [
    ["Audio", 3],
    ["Images", 2],
  ]);
  assert.equal((await gallery({ ...filter, q: "forest [FX]" })).matched, 3);
  assert.equal((await gallery({ ...filter, q: "Wind" })).matched, 1);
  assert.equal((await gallery(filter)).matched, 3);
  assert.equal((await gallery({ ...filter, tag: "field" })).matched, 0);
  await writer.change(library, path, { id, tag: "Field", action: "add" });
  const tagged = await gallery({ ...filter, tag: "field" });
  assert.deepEqual(
    tagged.assets.map((a) => a.path),
    [path],
  );
  assert.deepEqual(tagged.tags, [["field", 1]]);
  writer.previews.visibility(id, [cover], true);
  assert.equal((await gallery(filter)).total, 4);
  assert.equal((await gallery({ pack, view: "preview-only" })).matched, 1);
  assert.equal((await gallery({ pack, artwork: "1" })).matched, 2);
  const { entries } = await catalog.scan(library);
  writer.packs.change(id, entries, {
    action: "save",
    pack,
    name: "Windy",
    folder: null,
    paths: [path],
  });
  assert.equal((await gallery(filter)).matched, 0);
  assert.equal((await gallery({ pack, q: "windy" })).matched, 1);
  await writeFile(join(root, "new.wav"), "");
  assert.equal((await gallery({ q: "new.wav" })).matched, 0);
  assert.equal((await gallery({ q: "new.wav", refresh: "1" })).matched, 1);
});
