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
  const listing = await library.list("");
  assert.deepEqual(
    listing.entries.map((e) => e.name),
    ["Stone", "Notes.md"],
  );
  assert.deepEqual((await library.list("", "LICENSE")).entries, [
    { folder: false, path: "Stone/License.txt", name: "License.txt" },
  ]);
  assert.equal((await library.list("Stone", "notes")).entries.length, 0);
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
  assert.equal((await library.list("")).entries.length, 2);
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
