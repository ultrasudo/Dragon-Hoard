import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { once } from "node:events";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sourceLink } from "../src/assetDetails";
import { Catalog } from "../src/catalog";
import { createApp } from "../src/http";
import { Library } from "../src/library";
import {
  readSidecar,
  restoreSidecar,
  SidecarRecoveryError,
} from "../src/sidecar";

async function fixture(t: TestContext) {
  const tmp = await mkdtemp(join(tmpdir(), "hoard-metadata-"));
  const root = join(tmp, "Library");
  const folder = join(root, "Props");
  const path = "Props/Knight.fbx";
  const sidecar = join(root, path + ".dragon-hoard.json");
  const catalog = new Catalog(join(tmp, "catalog.sqlite"));
  t.after(async () => {
    catalog.close();
    await rm(tmp, { recursive: true, force: true });
  });
  await mkdir(folder, { recursive: true });
  await writeFile(join(root, path), "original");
  await writeFile(join(folder, "Knight.obj"), "variant");
  const library = await Library.open(root);
  const credits = {
    id: library.id,
    revision: 0,
    creator: "Oak Studio",
    source: "https://example.org/knight",
  };
  const refresh = () =>
    catalog.gallery(library, new URLSearchParams("refresh=1"));
  const tag = (name: string) =>
    catalog.change(library, path, { id: library.id, tag: name, action: "add" });
  return {
    tmp,
    root,
    folder,
    path,
    sidecar,
    catalog,
    library,
    credits,
    refresh,
    tag,
  };
}

test("a folder moved to a fresh library recovers only each file's own metadata", async (t) => {
  const { tmp, folder, path, sidecar, catalog, library, credits, tag } =
    await fixture(t);
  await tag("armor");
  const result = await catalog.metadata.save(library, path, credits);
  assert.equal(result.storage, "synced");
  await Promise.all([tag("Blue"), tag("hero")]);
  assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")), {
    version: 1,
    creator: credits.creator,
    source: credits.source,
    tags: ["armor", "blue", "hero"],
  });
  assert.equal((await readdir(folder)).length, 3);
  assert.equal(await readFile(join(folder, "Knight.fbx"), "utf8"), "original");
  const moved = join(tmp, "Moved");
  await cp(folder, moved, { recursive: true });
  const next = new Catalog();
  t.after(() => next.close());
  const gallery = await next.gallery(
    await Library.open(moved),
    new URLSearchParams(),
  );
  assert.equal(gallery.total, 2);
  const [asset, variant] = gallery.assets;
  assert.equal(asset.details.creator, credits.creator);
  assert.equal(asset.details.source, credits.source);
  assert.equal(asset.details.storage, "synced");
  assert.deepEqual(asset.tags, ["armor", "blue", "hero"]);
  assert.equal(variant.details.creator, "");
  assert.deepEqual(variant.tags, []);
});

test("missing, partial and newer external files leave a recoverable catalog copy", async (t) => {
  const { folder, sidecar, path, catalog, library, credits, refresh } =
    await fixture(t);
  const first = await catalog.metadata.save(library, path, credits);
  const original = await readFile(sidecar, "utf8");
  await unlink(sidecar);
  await writeFile(join(folder, ".hoard-interrupted.tmp"), "{");
  const missing = await refresh();
  assert.equal(missing.total, 2);
  assert.equal(missing.assets[0].details.storage, "missing");
  assert.equal(missing.assets[0].details.creator, credits.creator);
  await catalog.metadata.save(library, path, {
    ...credits,
    revision: first.revision,
  });
  assert.equal(await readFile(sidecar, "utf8"), original);
  await writeFile(sidecar, '{"version":1');
  const broken = (await refresh()).assets[0].details;
  assert.equal(broken.storage, "unreadable");
  assert.equal(broken.creator, credits.creator);
  await writeFile(sidecar, original.replace("Oak Studio", "New Studio"));
  const repaired = (await refresh()).assets[0].details;
  assert.equal(repaired.creator, "New Studio");
  await writeFile(sidecar, original);
  const edit = await catalog.metadata.save(library, path, {
    ...credits,
    creator: "Local edit",
    revision: repaired.revision,
  });
  assert.equal(edit.storage, "conflict");
  assert.equal(await readFile(sidecar, "utf8"), original);
  assert.equal((await refresh()).assets[0].details.creator, "Local edit");
  await unlink(sidecar);
  const retry = await catalog.metadata.save(library, path, {
    ...edit,
    id: library.id,
  });
  assert.equal(retry.storage, "synced");
  assert.equal(
    JSON.parse(await readFile(sidecar, "utf8")).creator,
    "Local edit",
  );
});

test("rollback leaves a newer external metadata edit untouched", async (t) => {
  const { root, catalog, library, path, credits, sidecar } = await fixture(t);
  await catalog.metadata.save(library, path, credits);
  const asset = join(root, path);
  const published = (await readSidecar(asset))!;
  const newer = JSON.stringify({
    ...published.metadata,
    creator: "Other studio",
  });
  await writeFile(sidecar, newer);
  for (const original of [undefined, published.bytes]) {
    await assert.rejects(
      restoreSidecar(asset, published.digest, original),
      SidecarRecoveryError,
    );
    assert.equal(await readFile(sidecar, "utf8"), newer);
  }
});

test("sidecar symlinks and unsupported schemas are never overwritten", async (t) => {
  const { tmp, sidecar, path, catalog, library, credits, refresh } =
    await fixture(t);
  const outside = join(tmp, "outside.json");
  await writeFile(outside, "private");
  await symlink(outside, sidecar);
  const saved = await catalog.metadata.save(library, path, credits);
  assert.equal(saved.storage, "conflict");
  assert.equal(await readFile(outside, "utf8"), "private");
  assert.equal(await readFile(sidecar, "utf8"), "private");
  await unlink(sidecar);
  await writeFile(sidecar, '{"version":2}');
  await catalog.metadata.save(library, path, {
    ...credits,
    revision: saved.revision,
  });
  assert.equal((await refresh()).assets[0].details.creator, credits.creator);
  assert.equal(await readFile(sidecar, "utf8"), '{"version":2}');
});

test("writing metadata requires authentication, library ownership and a current revision", async (t) => {
  const { library, catalog, path, credits } = await fixture(t);
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const url =
    "http://127.0.0.1:" +
    addr.port +
    "/api/metadata?" +
    new URLSearchParams({ path });
  const send = (body: object, authorization = "Bearer test") =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization },
      body: JSON.stringify(body),
    });
  assert.equal((await send(credits, "wrong")).status, 401);
  assert.equal((await send({ ...credits, id: "another" })).status, 400);
  assert.equal(
    (await send({ ...credits, source: "s".repeat(2049) })).status,
    400,
  );
  assert.equal((await send(credits)).status, 200);
  assert.equal((await send(credits)).status, 400);
  assert.equal(sourceLink(credits.source), credits.source);
  for (const text of [
    "Store name",
    "javascript:alert(1)",
    "file:///local.txt",
    "https://name:pass@example.com/",
  ])
    assert.equal(sourceLink(text), undefined);
});

test("independent catalogs cannot both report success for competing creates or edits", async (t) => {
  for (const create of [true, false]) {
    const { catalog, library, path, sidecar, credits, folder } =
      await fixture(t);
    const other = new Catalog();
    t.after(() => other.close());
    if (!create) {
      await catalog.metadata.save(library, path, credits);
      await other.scan(library);
    }
    const clients = [catalog, other];
    const results = await Promise.all(
      clients.map((client, i) =>
        client.metadata.save(library, path, {
          ...credits,
          creator: "Editor " + i,
          revision: create ? 0 : 1,
        }),
      ),
    );
    const winner = results.findIndex((result) => result.storage === "synced");
    assert.ok(winner >= 0);
    assert.equal(results[1 - winner].storage, "conflict");
    assert.equal(
      JSON.parse(await readFile(sidecar, "utf8")).creator,
      results[winner].creator,
    );
    for (const [i, client] of clients.entries()) {
      await client.scan(library, true);
      assert.deepEqual(client.metadata.get(library.id, path), results[i]);
    }
    assert.deepEqual((await readdir(folder)).sort(), [
      "Knight.fbx",
      "Knight.fbx.dragon-hoard.json",
      "Knight.obj",
    ]);
  }
});

test("tag saves respect a lock owned by another writer and keep local changes", async (t) => {
  const { catalog, library, credits, folder, sidecar, path, tag } =
    await fixture(t);
  await catalog.metadata.save(library, path, credits);
  await mkdir(join(folder, ".Knight.fbx.hoard-lock"));
  await tag("new");
  assert.equal(catalog.metadata.get(library.id, path).storage, "conflict");
  assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")).tags, []);
  const page = await catalog.gallery(library, new URLSearchParams("refresh=1"));
  assert.deepEqual(page.assets[0].tags, ["new"]);
  assert.deepEqual(await readdir(join(folder, ".Knight.fbx.hoard-lock")), []);
});

test("licenses are searchable, portable and preserved by tag edits and older clients", async (t) => {
  const { library, catalog, credits, path, tag, sidecar } = await fixture(t);
  const license = "CC BY 4.0";
  const saved = await catalog.metadata.save(library, path, {
    ...credits,
    license,
  });
  await tag("rock");
  assert.equal(JSON.parse(await readFile(sidecar, "utf8")).license, license);
  const legacy = await catalog.metadata.save(library, path, {
    ...credits,
    revision: saved.revision,
  });
  assert.equal(legacy.license, license);
  const fresh = new Catalog();
  t.after(() => fresh.close());
  const results = await fresh.gallery(
    library,
    new URLSearchParams({ q: "cc by" }),
  );
  assert.equal(results.matched, 1);
  assert.equal(results.assets[0].details.license, license);
  await assert.rejects(
    catalog.metadata.save(library, path, {
      ...credits,
      license: "x\ny",
      revision: legacy.revision,
    }),
  );
  await catalog.metadata.save(library, path, {
    ...credits,
    license: "",
    revision: legacy.revision,
  });
  assert.equal(JSON.parse(await readFile(sidecar, "utf8")).license, undefined);
});

test("search and tag filters match equivalent Unicode from a mounted drive without changing the stored paths", async (t) => {
  const { root, tag, library, catalog, credits, path, refresh } =
    await fixture(t);
  const filename = "Cafe\u0301.blend";
  await writeFile(join(root, filename), "mesh");
  await catalog.metadata.save(library, path, {
    ...credits,
    creator: "René",
    license: "Café usage",
  });
  await tag("Façade");
  await refresh();
  const matches = async (params: Record<string, string>) =>
    (await catalog.gallery(library, new URLSearchParams(params))).assets.map(
      (entry) => entry.path,
    );
  assert.deepEqual(await matches({ q: "CAFÉ.blend" }), [filename]);
  assert.deepEqual(await matches({ q: "rene\u0301" }), [path]);
  assert.deepEqual(await matches({ q: "cafe\u0301 usage" }), [path]);
  assert.deepEqual(await matches({ q: "fac\u0327ade" }), [path]);
  assert.deepEqual(await matches({ tag: "FAC\u0327ADE" }), [path]);
});

test("a hashtag with spaces never becomes an unremovable tag after saving", async (t) => {
  const { library, catalog, tag, path, refresh, credits, sidecar } =
    await fixture(t);
  await tag(" # #Props ");
  await tag("props");
  await catalog.metadata.save(library, path, credits);
  assert.deepEqual(JSON.parse(await readFile(sidecar, "utf8")).tags, ["props"]);
  await catalog.change(library, path, {
    id: library.id,
    action: "remove",
    tag: "props",
  });
  assert.deepEqual((await refresh()).assets[0].tags, []);
});
