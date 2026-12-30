import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
