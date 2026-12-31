import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { watch } from "../scripts/watch-main";

test("watch main applies a push only after approval, never overwrites edits and never switches branches", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "hoard watcher "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = join(root, "origin"),
    cwd = join(root, "work");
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
  await git(root, "init", "-b", "main", origin);
  async function push(value: string) {
    await writeFile(join(origin, "version"), value);
    await git(origin, "add", "version");
    await git(origin, "commit", "-m", value);
  }
  await push("one");
  await git(root, "clone", origin, cwd);
  const current = () => readFile(join(cwd, "version"), "utf8");
  const calls: string[] = [];
  await watch(
    cwd,
    async (command: string, signal?: string) => {
      calls.push(command);
      if (command === "ci") return;
      if (calls.filter((c) => c === "start").length === 1) {
        await push("two");
        for (let i = 0; i < 100; i++) {
          if (await readFile(signal!, "utf8").catch(() => "")) break;
          await new Promise((done) => setTimeout(done, 50));
        }
        assert.ok(await readFile(signal!, "utf8"));
        assert.equal(await current(), "one");
        await writeFile(signal! + ".approved", "yes");
      } else assert.equal(await current(), "two");
    },
    50,
  );
  assert.deepEqual(calls, ["ci", "start", "ci", "start"]);
  await push("three");
  await writeFile(join(cwd, "version"), "local edit");
  await watch(cwd, async () => {}, 50);
  assert.equal(await current(), "local edit");
  await git(cwd, "switch", "-c", "feature");
  await assert.rejects(
    watch(cwd, async () => {}, 50),
    /main/,
  );
});
