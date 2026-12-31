import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { watch } from "../scripts/watch-main";
import { installedVersion, updateNotes } from "../src/updateNotes";

const git = async (dir: string, ...args: string[]) => {
  await promisify(execFile)(
    "git",
    [
      "-c",
      "user.name=Local test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: dir },
  );
};

test("watch main applies a push only after approval, never overwrites edits and never switches branches", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "hoard watcher "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = join(root, "origin"),
    cwd = join(root, "work");
  await git(root, "init", "-b", "main", origin);
  async function push(value: string) {
    await writeFile(join(origin, "version"), value);
    await git(origin, "add", "version");
    await git(origin, "commit", "-m", value);
  }
  await push("one");
  await git(root, "clone", origin, cwd);
  const current = () => readFile(join(cwd, "version"), "utf8");
  const marker = join(root, "last-version.txt");
  const initial = await installedVersion(cwd, marker);
  assert.ok(initial);
  assert.equal(initial.notes, undefined);
  const calls: string[] = [];
  await watch(
    cwd,
    async (command, signal, previous) => {
      calls.push(command);
      if (command === "ci") return;
      if (calls.filter((c) => c === "start").length === 1) {
        await push("two");
        for (let i = 0; i < 100; i++) {
          if (await readFile(signal!, "utf8").catch(() => "")) break;
          await new Promise((done) => setTimeout(done, 50));
        }
        const target = await readFile(signal!, "utf8");
        const notes = await updateNotes(cwd, initial.revision, target);
        assert.deepEqual(notes?.subjects, ["two"]);
        assert.equal(notes?.total, 1);
        assert.equal(await current(), "one");
        await writeFile(signal! + ".approved", "yes");
      } else {
        assert.equal(await current(), "two");
        assert.equal(previous, initial.revision);
        const updated = await installedVersion(cwd, marker, previous);
        assert.deepEqual(updated?.notes?.subjects, ["two"]);
        assert.equal((await installedVersion(cwd, marker))?.notes, undefined);
      }
    },
    50,
  );
  assert.deepEqual(calls, ["ci", "start", "ci", "start"]);
  await push("Fix <wide> previews & HDRIs");
  await push("Correct the inspector’s spacing");
  await watch(cwd, async (command, _signal, previous) => {
    if (command !== "start") return;
    // An update found before the first launch has no saved version yet.
    const launched = await installedVersion(
      cwd,
      join(root, "fresh.txt"),
      previous,
    );
    assert.deepEqual(launched?.notes?.subjects, [
      "Correct the inspector’s spacing",
      "Fix <wide> previews & HDRIs",
    ]);
    assert.equal(launched?.notes?.total, 2);
    const legacy = await installedVersion(cwd, join(root, "older-watcher.txt"));
    assert.deepEqual(legacy?.notes, launched?.notes);
    assert.equal(
      (await installedVersion(cwd, marker))?.notes?.to,
      launched?.revision,
    );
  });
  await push("three");
  await writeFile(join(cwd, "version"), "local edit");
  await watch(cwd, async () => {}, 50);
  assert.equal(await current(), "local edit");
  await git(cwd, "switch", "-c", "feature");
  assert.equal(await installedVersion(cwd, marker), undefined);
  await assert.rejects(
    watch(cwd, async () => {}, 50),
    /main/,
  );
});

test("update summaries ignore invalid revisions and unavailable history", async () => {
  const id = "a".repeat(40);
  assert.equal(await updateNotes(".", id, "--all"), undefined);
  assert.equal(await updateNotes(".", id, id), undefined);
  assert.equal(await updateNotes(".", id, "b".repeat(40)), undefined);
});

test("a first manual pull shows only its new commits, with bounded titles and list size", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "hoard notes "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = join(root, "origin");
  const cwd = join(root, "work");
  await git(root, "init", "-b", "main", origin);
  const push = (title: string) =>
    git(origin, "commit", "--allow-empty", "-m", title);
  await push("Already installed");
  await git(root, "clone", origin, cwd);
  for (let index = 1; index <= 50; index++) await push("Change " + index);
  await push("Long ".repeat(80));
  await git(cwd, "pull", "--ff-only");
  const marker = join(root, "installed.txt");
  const notes = (await installedVersion(cwd, marker))?.notes;
  assert.ok(notes);
  assert.equal(notes.total, 51);
  assert.equal(notes.subjects.length, 50);
  assert.equal(notes.subjects[0].length, 300);
  assert.equal(notes.subjects.at(-1), "Change 2");
  assert.equal(await updateNotes(cwd, notes.to, notes.from), undefined);
  assert.equal((await installedVersion(cwd, marker))?.notes, undefined);
});
