import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  readdir,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { Library } from "../src/library";
import { createApp } from "../src/http";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "hoard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "Stone"));
  await writeFile(join(root, "Stone", "License.txt"), "credit");
  await writeFile(join(root, "Notes.md"), "notes");
  await mkdir(join(root, ".git"));
  return { root, library: await Library.open(root) };
}

test("browse and recursive search preserve the original tree", async (t) => {
  const { root, library } = await fixture(t);
  const before = await readdir(root, { recursive: true });
  const listing = await library.scan();
  assert.deepEqual(
    listing.entries.map((e) => e.path),
    ["Stone/License.txt", "Notes.md"],
  );
  assert.deepEqual(await readdir(root, { recursive: true }), before);
  assert.equal(
    await readFile(join(root, "Stone", "License.txt"), "utf8"),
    "credit",
  );
});

test("reject hidden paths, traversal and directory links", async (t) => {
  const { root, library } = await fixture(t);
  await symlink(tmpdir(), join(root, "outside"), "junction");
  for (const name of [
    "../file",
    "/etc/passwd",
    ".git/config",
    "Stone/../Notes.md",
    "..\\file",
    "outside",
  ]) {
    await assert.rejects(library.resolve(name));
  }
  assert.equal((await library.scan()).entries.length, 2);
});

test("server requires credentials and streams only requested bytes", async (t) => {
  const { library } = await fixture(t);
  const authorization = "Bearer " + crypto.randomUUID();
  const server = createApp(() => library, authorization).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  const file = base + "/api/file?path=Stone%2FLicense.txt";
  assert.equal((await fetch(file)).status, 401);
  const headers = { authorization };
  const partial = await fetch(file, {
    headers: { ...headers, range: "bytes=1-3" },
  });
  assert.equal(partial.status, 206);
  assert.equal(await partial.text(), "red");
  for (const [range, expected, interval] of [
    ["bytes=-2", "it", "4-5"],
    ["bytes=-999", "credit", "0-5"],
    ["bytes=3-", "dit", "3-5"],
    ["bytes=1-99", "redit", "1-5"],
  ]) {
    const response = await fetch(file, { headers: { ...headers, range } });
    assert.equal(response.status, 206);
    assert.equal(
      response.headers.get("content-range"),
      "bytes " + interval + "/6",
    );
    assert.equal(
      response.headers.get("content-length"),
      String(expected.length),
    );
    assert.equal(await response.text(), expected);
  }
  const head = await fetch(file, {
    method: "HEAD",
    headers: { ...headers, range: "bytes=-2" },
  });
  assert.equal(head.status, 206);
  assert.equal(head.headers.get("content-length"), "2");
  assert.equal(await head.text(), "");
  const empty = await fetch(file, {
    headers: { ...headers, range: "bytes=-0" },
  });
  assert.equal(empty.status, 416);
  assert.equal(empty.headers.get("content-range"), "bytes */6");
  assert.equal(
    (await fetch(file, { headers: { ...headers, range: "bytes=9-" } })).status,
    416,
  );
  assert.equal(
    await (await fetch(file + "&download", { headers })).text(),
    "credit",
  );
  assert.equal(
    (await fetch(base + "/api/file?path=..%2Fsecret", { headers })).status,
    404,
  );
  assert.equal((await fetch(file, { method: "DELETE", headers })).status, 405);
});

import { Catalog } from "../src/catalog";

test("gallery includes nested assets, pages beyond 500 and persists tags outside the library", async (t) => {
  const { root, library } = await fixture(t);
  const data = await mkdtemp(join(tmpdir(), "catalog-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const db = join(data, "tags.db");
  const first = new Catalog(db);
  await Promise.all(
    Array.from({ length: 512 }, (_, i) =>
      writeFile(join(root, "Stone", i + ".obj"), ""),
    ),
  );
  const path = "Stone/License.txt";
  const tag = { id: library.id, tag: " Stone Work ", action: "add" };
  await first.change(library, path, tag);
  await first.change(library, path, tag);
  await assert.rejects(first.change(library, "Stone", tag));
  await assert.rejects(first.change(library, path, { ...tag, id: "other" }));
  first.close();
  const catalog = new Catalog(db);
  t.after(() => catalog.close());
  const get = (params: string) =>
    catalog.gallery(library, new URLSearchParams(params));
  const all = await get("offset=480");
  assert.equal(all.total, 514);
  assert.equal(all.assets.length, 34);
  assert.equal((await get("kind=3D+models")).matched, 512);
  const firstPage = await get("q=stone&kind=3D+models");
  const secondPage = await get("q=stone&kind=3D+models&offset=60");
  assert.equal(firstPage.matched, 512);
  assert.equal(secondPage.matched, 512);
  assert.equal(secondPage.assets[0].name, "60.obj");
  assert.equal((await get("q=stone%2F6&kind=3D+models")).matched, 11);
  assert.equal((await get("q=stone&kind=3D+models")).matched, 512);
  const result = await get("tag=stone+work");
  assert.deepEqual(
    result.assets.map((a) => a.path),
    [path],
  );
  assert.deepEqual(result.tags, [["stone work", 1]]);
  assert.equal((await get("q=WORK")).matched, 1);
  await catalog.change(library, path, { ...tag, action: "remove" });
  assert.equal((await get("tag=stone+work")).matched, 0);
  assert.equal(await readFile(join(root, path), "utf8"), "credit");
});

test("tag writes require authentication and JSON", async (t) => {
  const { library } = await fixture(t);
  const server = createApp(() => library, "Bearer test").listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  const headers = {
    authorization: "Bearer test",
    "content-type": "application/json",
  };
  const url = base + "/api/tags?path=Notes.md";
  const post = {
    method: "POST",
    body: JSON.stringify({ action: "add", tag: "ref", id: library.id }),
  };
  assert.equal((await fetch(url, post)).status, 401);
  assert.equal(
    (
      await fetch(url, {
        ...post,
        headers: { authorization: headers.authorization },
      })
    ).status,
    405,
  );
  assert.equal((await fetch(url, { ...post, headers })).status, 204);
  const gallery = await (
    await fetch(base + "/api/gallery?tag=ref", { headers })
  ).json();
  assert.deepEqual(gallery.assets[0].tags, ["ref"]);
});

test("artist covers match variants within their directory and leave unrelated files visible", async (t) => {
  const { root, library } = await fixture(t);
  for (const file of [
    "Stone/Rock.preview.png",
    "Stone/Rock.fbx",
    "Stone/Rock.glb",
    "Rock.obj",
    "Loose.preview.jpg",
  ])
    await writeFile(join(root, file), "");
  const { entries } = await library.scan();
  assert.equal(
    entries.filter((e) => e.cover === "Stone/Rock.preview.png").length,
    2,
  );
  assert.equal(entries.find((e) => e.path === "Rock.obj")?.cover, undefined);
  assert.equal(
    entries.some((e) => e.path === "Stone/Rock.preview.png"),
    false,
  );
  assert.ok(entries.some((e) => e.path === "Loose.preview.jpg"));
});

test("asset credits are searchable, scoped to the library and protected against stale edits", async (t) => {
  const { root, library } = await fixture(t);
  const data = await mkdtemp(join(tmpdir(), "credits-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const db = join(data, "catalog.sqlite");
  const catalog = new Catalog(db);
  const path = "Stone/License.txt";
  const value = {
    id: library.id,
    source: " https://example.org/items/123 ",
    creator: " Écho Audio ",
    revision: 0,
  };
  await assert.rejects(catalog.metadata.save(library, "../outside", value));
  await assert.rejects(
    catalog.metadata.save(library, path, { ...value, id: "other" }),
  );
  await assert.rejects(
    catalog.metadata.save(library, path, { ...value, creator: 42 }),
  );
  const saved = await catalog.metadata.save(library, path, value);
  assert.equal(saved.creator, "Écho Audio");
  assert.equal(saved.source, "https://example.org/items/123");
  assert.equal(catalog.metadata.get("other", path).source, "");
  await assert.rejects(catalog.metadata.save(library, path, value), /changed/);
  catalog.close();
  const next = new Catalog(db);
  t.after(() => next.close());
  for (const q of ["éCHO", "EXAMPLE.ORG/items"]) {
    const results = await next.gallery(library, new URLSearchParams({ q }));
    assert.equal(results.matched, 1);
    assert.equal(results.assets[0].path, path);
    assert.equal(results.assets[0].details.creator, "Écho Audio");
  }
  await next.metadata.save(library, path, {
    ...saved,
    id: library.id,
    source: "",
    creator: "",
  });
  assert.equal(
    (await next.gallery(library, new URLSearchParams({ q: "écho" }))).matched,
    0,
  );
  assert.equal(await readFile(join(root, path), "utf8"), "credit");
});

test("single-file imports stream into the root without overwrites or pack setup", async (t) => {
  const { library, root } = await fixture(t);
  const catalog = new Catalog();
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => {
    server.close();
    catalog.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port + "/api/import?";
  const send = (
    name: string,
    body: string | Buffer<ArrayBuffer> = "file",
    id = library.id,
    authorization = "Bearer test",
  ) =>
    fetch(url + new URLSearchParams({ name }), {
      method: "POST",
      body,
      headers: {
        authorization,
        "X-Hoard-Library": id,
        "content-type": "application/octet-stream",
      },
    });
  await catalog.scan(library);
  assert.equal(
    (await send("one.fbx", "data", library.id, "wrong")).status,
    401,
  );
  assert.equal((await send("one.fbx", "data", "other")).status, 409);
  for (const name of [
    "../file",
    "nested/one",
    "nested\\one",
    ".git",
    "Notes.md.dragon-hoard.json",
    "x.preview.png",
    "CON.txt",
    "",
  ]) {
    assert.equal((await send(name)).status, 400, name);
  }
  assert.equal((await send("Notes.md")).status, 409);
  assert.equal(await readFile(join(root, "Notes.md"), "utf8"), "notes");
  const name = "Château #1.fbx";
  const data = Buffer.alloc(13 * 1024 * 1024, 42);
  assert.equal((await send(name, data)).status, 201);
  assert.deepEqual(await readFile(join(root, name)), data);
  const page = await catalog.gallery(library, new URLSearchParams({ q: name }));
  assert.equal(page.matched, 1);
  assert.equal(page.assets[0].packId, undefined);
  const competing = await Promise.all([
    send("same.glb", "first"),
    send("same.glb", "second"),
  ]);
  assert.deepEqual(competing.map((res) => res.status).sort(), [201, 409]);
  assert.equal(
    await readFile(join(root, "same.glb"), "utf8"),
    competing[0].status === 201 ? "first" : "second",
  );
  assert.ok(!(await readdir(root)).some((file) => file.endsWith(".tmp")));
});
