import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";

export interface UpdateNotes {
  from: string;
  to: string;
  total: number;
  subjects: string[];
}

export interface DesktopUpdate {
  status: "available" | "installed";
  notes?: UpdateNotes;
}

// Read only local history in the application checkout. Neither the renderer
// nor the asset library supplies a working directory or Git arguments.
async function git(cwd: string, ...args: string[]) {
  const { stdout } = await promisify(execFile)("git", args, {
    cwd,
    timeout: 5000,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" },
  });
  return stdout.trim();
}

const revisionId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;

export async function updateNotes(
  cwd: string,
  from: string,
  to: string,
): Promise<UpdateNotes | undefined> {
  if (from === to || !revisionId.test(from) || !revisionId.test(to)) return;
  try {
    const counts = await git(
      cwd,
      "rev-list",
      "--left-right",
      "--count",
      from + "..." + to,
    );
    const [ahead, total] = counts.split(/\s+/).map(Number);
    if (ahead !== 0 || !total) return;
    const log = await git(
      cwd,
      "log",
      "--no-show-signature",
      "--no-notes",
      "--format=%s",
      "-z",
      "--max-count=50",
      from + ".." + to,
      "--",
    );
    const subjects = log
      .split("\0")
      .slice(0, -1)
      .map((text) => {
        const subject = text.replace(/[\x00-\x1f\x7f]/g, " ").trim();
        return subject.length > 300
          ? subject.slice(0, 299) + "…"
          : subject || "Untitled commit";
      });
    return { from, to, total, subjects };
  } catch {
    // Missing or shallow history must never block an update.
    return;
  }
}

// Older launchers did not pass the previous revision. On the first run,
// accept only a recorded fast-forward to this exact commit, never a clone.
async function lastFastForward(cwd: string, revision: string) {
  const history = await git(
    cwd,
    "reflog",
    "show",
    "-2",
    "--no-show-signature",
    "--format=%H%x00%gs",
    "HEAD",
  ).catch(() => "");
  const [current, previous] = history.split(/\r?\n/);
  const [head, action] = current.split("\0");
  if (
    head === revision &&
    (action === "merge " + revision + ": Fast-forward" ||
      /^pull(?: .*)?: Fast-forward$/.test(action))
  )
    return previous?.split("\0")[0];
}

// Record the version once the window has loaded. A manual fast-forward
// between sessions should show the same notes as a watcher restart.
export async function installedVersion(
  cwd: string,
  marker: string,
  previous?: string,
) {
  const head = await git(
    cwd,
    "rev-parse",
    "HEAD",
    "--symbolic-full-name",
    "HEAD",
  ).catch(() => "");
  const [revision, branch] = head.split(/\s+/);
  if (branch !== "refs/heads/main" || !revisionId.test(revision)) return;
  const saved = await readFile(marker, "utf8").catch(() => "");
  const from =
    previous || saved.trim() || (await lastFastForward(cwd, revision)) || "";
  const notes = await updateNotes(cwd, from, revision);
  if (saved !== revision) await writeFile(marker, revision).catch(() => {});
  return { revision, notes };
}
