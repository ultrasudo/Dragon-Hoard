import { once } from "node:events";
import { Catalog } from "../src/catalog";
import { Library } from "../src/library";
import { createApp } from "../src/http";
import { supportedDownload } from "../src/inbox";
import { suggestVariant, isModel } from "../src/modelFiles";
import { ZipFile } from "yazl";
import { buffer } from "node:stream/consumers";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  inspectArchive,
  sevenZip,
  unpackArchive,
} from "../src/archives/reader";

// A tiny stored RAR containing our descriptor, dummy asset and payload.
// 7-Zip can read RAR but cannot create one for the tests.
const rar = Buffer.from(
  "UmFyIRoHAM+QcwAADQAAAAAAAADKfnQAgDwABQAAAAUAAAADgsXB5gAAAAAUMBwApIEAAFBhY2svQ29udGVudC9NZXNoZXMvT2FrLnVleHBkYXRhCn+2dACAPgAGAAAABgAAAAPS7ESJAAAAABQwHgCkgQAAUGFjay9Db250ZW50L01lc2hlcy9PYWsudWFzc2V0Y2Fmw6kKrAJ0AIAyABwAAAAcAAAAA6dG9uYAAAAAFDASAKSBAABQYWNrL1Rlc3QudXByb2plY3R7IkVuZ2luZUFzc29jaWF0aW9uIjoiNS40In0KBLB7AAAHAA==",
  "base64",
);

async function workspace(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "dragon-archives-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("RAR detection uses the internal descriptor, preserves paths and rejects a changed original", async (t) => {
  const root = await workspace(t);
  const file = join(root, "No hints.RAR");
  await writeFile(file, rar);
  const { summary } = await inspectArchive(file, t.signal);
  assert.equal(summary.project, "Pack/Test.uproject");
  assert.equal(summary.assets, 1);
  assert.equal(summary.count, 3);
  await unpackArchive(file, join(root, "out"), summary.version, t.signal);
  assert.equal(
    await readFile(join(root, "out/Pack/Content/Meshes/Oak.uasset"), "utf8"),
    "café\n",
  );
  assert.equal(
    await readFile(join(root, "out/Pack/Content/Meshes/Oak.uexp"), "utf8"),
    "data\n",
  );
  const changed = Buffer.from(rar);
  changed[rar.indexOf("data\n")] = 0;
  await writeFile(file, changed);
  await assert.rejects(
    unpackArchive(file, join(root, "again"), summary.version, t.signal),
    /changed/,
  );
  const current = await inspectArchive(file, t.signal);
  await assert.rejects(
    unpackArchive(file, join(root, "broken"), current.version, t.signal),
    /checksum|Cannot read/,
  );
});

for (const type of ["zip", "7z"])
  test(
    type + " preserves nested and empty files and skips hidden metadata",
    async (t) => {
      const root = await workspace(t);
      const folder = join(root, "Content/Maps");
      await mkdir(folder, { recursive: true });
      const data = Buffer.alloc(512 * 1024 + 5, 42);
      await writeFile(join(folder, "Markét.umap"), data);
      await writeFile(join(folder, "Empty.ubulk"), "");
      await writeFile(join(folder, ".DS_Store"), "hidden");
      await writeFile(join(folder, "Markét.umap.dragon-hoard.json"), "foreign");
      const file = join(root, "package." + type);
      execFileSync(sevenZip, ["a", file, "Content"], { cwd: root });
      const { summary } = await inspectArchive(file, t.signal);
      assert.equal(summary.projects, 0);
      assert.equal(summary.maps, 1);
      assert.equal(summary.count, 2);
      assert.equal(summary.skipped, 2);
      const paths = await unpackArchive(
        file,
        join(root, "out"),
        summary.version,
        t.signal,
      );
      assert.equal(paths.length, 2);
      assert.deepEqual(
        await readFile(join(root, "out/Content/Maps/Markét.umap")),
        data,
      );
      assert.equal(
        (await readFile(join(root, "out/Content/Maps/Empty.ubulk"))).length,
        0,
      );
    },
  );

test("encrypted, corrupt and canceled archives never return a usable manifest", async (t) => {
  const root = await workspace(t);
  const file = join(root, "private.7z");
  await writeFile(join(root, "Test.uproject"), "{}");
  execFileSync(sevenZip, ["a", "-pprivate", file, "Test.uproject"], {
    cwd: root,
  });
  await assert.rejects(inspectArchive(file, t.signal), /Encrypted/);
  await writeFile(file, "not an archive");
  await assert.rejects(inspectArchive(file, t.signal), /Cannot read/);
  await assert.rejects(inspectArchive(file, AbortSignal.abort()), {
    name: "AbortError",
  });
});

async function archiveServer(t: TestContext) {
  const tmp = await workspace(t);
  const root = join(tmp, "Library");
  await mkdir(root);
  const library = Library.network(root, join(tmp, "cache"));
  const catalog = new Catalog(join(tmp, "catalog.sqlite"));
  const server = createApp(() => library, "Bearer test", catalog).listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  t.after(() => {
    server.close();
    catalog.close();
    library.drive!.close();
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const base = "http://127.0.0.1:" + addr.port;
  const headers = {
    authorization: "Bearer test",
    "x-hoard-library": library.id,
  };
  const gallery = (q = "") => catalog.gallery(library, new URLSearchParams(q));
  await gallery();
  const url = (path: string) =>
    base + "/api/archive?" + new URLSearchParams({ path, id: library.id });
  const inspect = (path: string) => fetch(url(path), { headers });
  const extract = (
    path: string,
    version: string,
    name: string,
    id = library.id,
  ) =>
    fetch(url(path), {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/json",
        "x-hoard-library": id,
      },
      body: JSON.stringify({ name, version }),
    });
  const upload = (name: string) =>
    fetch(base + "/api/import?" + new URLSearchParams({ name }), {
      method: "POST",
      headers,
      body: new Uint8Array(rar),
    });
  return { root, library, catalog, upload, inspect, extract, gallery };
}

test("a RAR import detects a project, then extracts a separate NAS pack with the same credits", async (t) => {
  const { root, library, catalog, upload, inspect, extract, gallery } =
    await archiveServer(t);
  const path = "store.rar";
  assert.equal((await upload(path)).status, 201);
  const [entry] = (await gallery("kind=Unreal+projects&q=Test.uproject"))
    .assets;
  assert.equal(entry.name, path);
  assert.equal(entry.archive?.assets, 1);
  assert.deepEqual(await readdir(root), [path]);
  await catalog.metadata.save(library, path, {
    id: library.id,
    creator: "Studio",
    source: "https://example.org",
    license: "Standard",
    revision: 0,
  });
  await catalog.change(library, path, {
    id: library.id,
    action: "add",
    tag: "forest",
  });
  const { version } = await (await inspect(path)).json();
  assert.equal((await extract(path, version, "../bad")).status, 400);
  assert.equal((await extract(path, version, "Forest", "old")).status, 409);
  assert.equal((await extract(path, "old", "Forest")).status, 409);
  const response = await extract(path, version, "Forest");
  assert.equal(response.status, 201, response.ok ? "" : await response.text());
  const { pack } = await response.json();
  const data = await gallery("pack=" + pack);
  assert.equal(data.matched, 1);
  const [project] = data.assets;
  assert.equal(project.path, "Forest/Pack/Test.uproject");
  assert.equal(project.unreal?.files, 3);
  assert.equal(project.details.creator, "Studio");
  assert.equal(project.details.license, "Standard");
  assert.deepEqual(project.tags, ["forest"]);
  assert.equal(library.drive!.copies.paths().size, 0);
  assert.equal((await extract(path, version, "Forest")).status, 409);
  assert.deepEqual(await readFile(join(root, path)), rar);
  assert.equal((await inspect("../store.rar")).status, 404);
});

test("existing content-only 7Z archives are indexed on demand, without writing to the share", async (t) => {
  const { root, inspect, gallery, extract } = await archiveServer(t);
  const source = join(root, ".source");
  await mkdir(join(source, "Content"), { recursive: true });
  await writeFile(join(source, "Content/Tree.uasset"), "asset");
  await writeFile(join(source, "Content/Tree.uexp"), "payload");
  const path = "tree.7z";
  execFileSync(sevenZip, ["a", join(root, path), "Content"], { cwd: source });
  assert.equal((await gallery("refresh")).assets[0].kind, "Archives");
  const info = await (await inspect(path)).json();
  assert.equal(info.projects, 0);
  assert.equal(info.assets, 1);
  assert.equal((await gallery()).assets[0].kind, "Unreal assets");
  assert.deepEqual((await readdir(root)).sort(), [".source", path]);
  const response = await extract(path, info.version, "Tree");
  assert.equal(response.status, 201);
  const result = await gallery("pack=" + (await response.json()).pack);
  assert.equal(result.assets[0].unreal?.files, 2);
  assert.equal(
    await readFile(join(root, "Tree/Content/Tree.uexp"), "utf8"),
    "payload",
  );
});

test("changed and corrupt archives never publish a partial folder", async (t) => {
  const { root, inspect, extract, gallery, upload } = await archiveServer(t);
  const path = "change.rar";
  await upload(path);
  const { version } = await (await inspect(path)).json();
  const bad = Buffer.from(rar);
  bad[rar.indexOf("data\n")] = 1;
  await writeFile(join(root, path), bad);
  assert.equal((await extract(path, version, "Fail")).status, 409);
  const current = await (await inspect(path)).json();
  assert.equal((await extract(path, current.version, "Fail")).status, 400);
  assert.deepEqual(await readdir(root), [path]);
  assert.equal((await gallery()).packs.length, 0);
});

test("alternate model and material archives are accepted across the supported formats", () => {
  for (const ext of ["rar", "7z", "zip"]) {
    assert.equal(supportedDownload("Tree." + ext), true);
    assert.equal(supportedDownload("Tree_exr_raw." + ext), true);
    assert.equal(
      suggestVariant("Tree_UE5_project." + ext).format,
      "Unreal project",
    );
    assert.equal(isModel(suggestVariant("Tree." + ext)), false);
    assert.equal(isModel(suggestVariant("Tree_fbx_high." + ext)), true);
  }
});

test("reject unsafe paths, duplicate filenames and links before writing anything", async (t) => {
  const root = await workspace(t);
  const file = join(root, "package.zip");
  const zip = new ZipFile();
  zip.addBuffer(Buffer.from("data"), "ok/File.txt");
  zip.end();
  const data = await buffer(zip.outputStream);
  // Use the same length in the local entry and the central directory.
  await writeFile(
    file,
    Buffer.from(
      data.toString("latin1").replaceAll("ok/File.txt", "../File.txt"),
      "latin1",
    ),
  );
  await assert.rejects(inspectArchive(file, t.signal), /unsafe path/);
  const collision = new ZipFile();
  collision.addBuffer(Buffer.from("a"), "File.txt");
  collision.addBuffer(Buffer.from("b"), "file.txt");
  collision.end();
  await writeFile(file, await buffer(collision.outputStream));
  await assert.rejects(inspectArchive(file, t.signal), /conflicting paths/);
  const links = new ZipFile();
  links.addBuffer(Buffer.from("target"), "link", { mode: 0o120777 });
  links.end();
  await writeFile(file, await buffer(links.outputStream));
  await assert.rejects(
    inspectArchive(file, t.signal),
    /Links and special files/,
  );
});

test("quick archive exits cannot drain the first bytes before a nested output folder is ready", async (t) => {
  const root = await workspace(t);
  const path = join(root, "sample.rar");
  await writeFile(path, rar);
  const { version } = await inspectArchive(path, t.signal);
  for (let i = 0; i < 6; i++) {
    const stage = join(root, String(i), "a/b/c/d/e/f");
    await unpackArchive(path, stage, version, t.signal);
    assert.equal(
      await readFile(join(stage, "Pack/Content/Meshes/Oak.uexp"), "utf8"),
      "data\n",
    );
  }
});
