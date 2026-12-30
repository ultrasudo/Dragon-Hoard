import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdir, mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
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
  const images = await (
    await fetch(base + "gallery?artwork=1", { headers })
  ).json();
  assert.deepEqual(
    images.assets.map((a: { path: string }) => a.path),
    ["Forest/COVER.JPG", "Forest/folder.png"],
  );
  assert.deepEqual(catalog.previews.ids(library.id, { pack }), []);
});
