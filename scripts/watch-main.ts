// Opt-in desktop launcher. Uses only Node built-ins so npm ci can replace
// node_modules between runs. No Git commands are exposed to the renderer.
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

type Run = (
  command: "ci" | "start",
  request?: string,
  previous?: string,
) => Promise<void>;

const runNpm: Run = (command, request, previous) => {
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Start the launcher with npm run watch.");
  return new Promise<void>((done, reject) => {
    const child = spawn(process.execPath, [npm, command], {
      stdio: "inherit",
      env: {
        ...process.env,
        HOARD_UPDATE_SIGNAL: request,
        HOARD_UPDATED_FROM: previous,
      },
    });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? done() : reject(new Error("npm " + command + " failed.")),
    );
  });
};

export async function watch(cwd: string, run: Run, interval = 15000) {
  const git = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)("git", args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      windowsHide: true,
      timeout: 30000,
    });
    return stdout.trim();
  };
  const onMain = async () => (await git("branch", "--show-current")) === "main";
  if (!(await onMain()))
    throw new Error("Run the updater in a checkout of main.");

  let lastWarning = "";
  function warn(message: string) {
    if (lastWarning !== message) console.warn(message);
    lastWarning = message;
  }
  async function available() {
    try {
      if (!(await onMain()) || (await git("status", "--porcelain"))) {
        warn(
          "Updates paused. Use a clean main checkout. Commit or stash your local changes first.",
        );
        return;
      }
      await git(
        "fetch",
        "--quiet",
        "--no-tags",
        "origin",
        "refs/heads/main:refs/remotes/origin/main",
      );
      const [ahead, behind] = (
        await git("rev-list", "--left-right", "--count", "HEAD...origin/main")
      )
        .split(/\s+/)
        .map(Number);
      if (ahead) {
        warn(
          "Updates paused. Your branch has local commits. Reconcile it with origin/main first.",
        );
        return;
      }
      lastWarning = "";
      if (behind) return await git("rev-parse", "origin/main");
    } catch {
      warn(
        "Could not check origin/main. Check your connection and Git credentials. Retrying automatically.",
      );
    }
  }

  let target = await available();
  let install = !existsSync(
    join(cwd, "node_modules", "electron", "package.json"),
  );
  for (;;) {
    let previous: string | undefined;
    if (target) {
      if (!(await onMain()) || (await git("status", "--porcelain")))
        throw new Error(
          "Checkout changed. Resolve local edits before restarting.",
        );
      // Equivalent to a fast-forward-only pull of the revision we just fetched.
      previous = await git("rev-parse", "HEAD");
      await git("merge", "--ff-only", target);
      console.log("Updated main to " + target.slice(0, 8));
      install = true;
    }
    if (install) await run("ci");
    const dir = await mkdtemp(join(tmpdir(), "dragon-hoard-watch-"));
    const request = join(dir, "restart");
    const controller = new AbortController();
    const { signal } = controller;
    async function poll() {
      while (!signal.aborted) {
        await delay(interval, undefined, { signal });
        const next = await available();
        if (!next || signal.aborted) continue;
        console.log("Update available. Waiting for Dragon Hoard to finish.");
        await writeFile(request + ".tmp", next);
        await rename(request + ".tmp", request);
        return next;
      }
    }
    console.log(
      "Watching origin/main every " +
        interval / 1000 +
        " seconds. Close Dragon Hoard to stop.",
    );
    const pending = poll().catch((error) => {
      if (!signal.aborted) console.error(error);
      return undefined;
    });
    try {
      await run("start", request, previous);
    } finally {
      controller.abort();
      target = await pending;
      const approved = existsSync(request + ".approved");
      await rm(dir, { force: true, recursive: true });
      if (!approved) target = undefined;
    }
    if (!target) return;
  }
}

if (import.meta.main) {
  const seconds = Number(process.env.HOARD_WATCH_SECONDS ?? 15);
  if (!Number.isInteger(seconds) || seconds < 2 || seconds > 3600)
    throw new Error("Set HOARD_WATCH_SECONDS between 2 and 3600.");
  await watch(resolve(import.meta.dirname, ".."), runNpm, seconds * 1000);
}
