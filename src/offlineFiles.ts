import { digest } from "./fileStorage";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, type Stats } from "node:fs";
import { lstat, link, mkdir, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";

interface RemoteSource {
  stat: () => Promise<{ size: number; mtimeMs: number }>;
  open: () => Promise<Readable>;
}

// File Station supplies size and modification time. A mounted drive also
// lets us detect a different file with the same size and timestamp.
type FileStamp = Pick<Stats, "size" | "mtimeMs"> &
  Partial<Pick<Stats, "dev" | "ino" | "ctimeMs">>;

function sameFile(before: FileStamp, after: FileStamp | undefined) {
  return (
    !!after &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs &&
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.ctimeMs === after.ctimeMs
  );
}

export class CopyError extends Error {}

async function inspect(path: string) {
  try {
    const info = await lstat(path);
    if (!info.isFile())
      throw new CopyError("A folder or link occupies this path.");
    return info;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

// All mutations are confined to an app-owned directory. No copy operation
// accepts a destination from the renderer or writes back to the network.
export class OfflineFiles {
  revision = 0;
  private readonly record;
  constructor(
    private db: DatabaseSync,
    readonly root: string,
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS copies (
        path TEXT PRIMARY KEY, size INTEGER NOT NULL, sourceTime REAL NOT NULL,
        digest TEXT NOT NULL
      );
    `);
    this.record = db.prepare(
      "SELECT size,sourceTime,digest FROM copies WHERE path=?",
    );
  }

  // Keep the digest so a later sync can still protect local edits. A replaced
  // source must not be shadowed by the old offline file in the inspector.
  invalidate(paths: Iterable<string>) {
    const mark = this.db.prepare(
      "UPDATE copies SET sourceTime=-1 WHERE path=?",
    );
    for (const path of paths) if (mark.run(path).changes) this.revision++;
  }

  paths(includeStale = false) {
    return new Set(
      this.db
        .prepare(
          includeStale
            ? "SELECT path FROM copies"
            : "SELECT path FROM copies WHERE sourceTime != -1",
        )
        .all()
        .map((row) => String(row.path)),
    );
  }

  summary() {
    const row = this.db
      .prepare("SELECT count(*) AS count, sum(size) AS bytes FROM copies")
      .get()!;
    return { count: Number(row.count), bytes: Number(row.bytes) };
  }

  private async destination(path: string, create = false) {
    const parts = path.split("/");
    if (
      parts.some(
        (part) => !part || part.startsWith(".") || /[\\:\0]/.test(part),
      )
    )
      throw new CopyError("Invalid asset path.");
    const name = parts.pop()!;
    let dir = this.root;
    for (const part of ["", ...parts]) {
      dir = join(dir, part);
      if (create) {
        try {
          await mkdir(dir);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        }
      }
      if (!(await lstat(dir)).isDirectory())
        throw new CopyError("Local folders must not be links.");
    }
    return join(dir, name);
  }

  async find(path: string) {
    const record = this.record.get(path);
    if (!record || record.sourceTime === -1) return;
    try {
      const file = await this.destination(path);
      if (await inspect(file)) return file;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.forget(path);
  }

  private forget(path: string) {
    this.db.prepare("DELETE FROM copies WHERE path=?").run(path);
    this.revision++;
  }

  private async verify(file: string, expected: string, signal: AbortSignal) {
    if ((await digest(file, signal)) !== expected)
      throw new CopyError(
        "This local copy has edits. Move it out of the offline folder before continuing.",
      );
  }

  async prepareRemoval(path: string, signal: AbortSignal) {
    const row = this.record.get(path);
    if (!row) throw new CopyError("No local copy.");
    const file = await this.find(path);
    if (!file) return;
    const before = await lstat(file);
    await this.verify(file, String(row.digest), signal);

    // Another file in the group might take minutes to verify. Re-resolve
    // the path and reject edits or replacements made during that time.
    return async () => {
      const current = await this.find(path);
      if (!current) return;
      const after = await lstat(current);
      if (!sameFile(before, after))
        throw new CopyError(
          "Local file changed during verification. Retry after checking your edits.",
        );
      signal.throwIfAborted();
      await unlink(current);
      this.forget(path);
    };
  }

  async keep(
    path: string,
    source: string | RemoteSource,
    signal: AbortSignal,
    report: (done: number, total: number) => void,
  ) {
    signal.throwIfAborted();
    const stat =
      typeof source === "string" ? () => inspect(source) : source.stat;
    const before = await stat();
    if (!before) throw new CopyError("The original is unavailable.");
    const file = await this.destination(path, true);
    const local = await inspect(file);
    const row = this.record.get(path);
    if (local && !row)
      throw new CopyError("An unrelated local file already exists.");
    if (
      local &&
      row &&
      before.size === row.size &&
      before.mtimeMs === row.sourceTime &&
      local.size === row.size
    )
      return;
    const temp = join(dirname(file), ".transfer-" + randomUUID());
    const hash = createHash("sha256");
    let received = 0;
    const stream: Readable =
      typeof source === "string"
        ? createReadStream(source, { signal })
        : await source.open();
    try {
      stream.on("data", (chunk) => {
        received += chunk.length;
        hash.update(chunk);
        report(received, before.size);
      });
      await pipeline(
        stream,
        createWriteStream(temp, { flags: "wx", flush: true }),
        { signal },
      );
      if (local && row) await this.verify(file, String(row.digest), signal);
      // Verification of a large local file can outlast the transfer itself.
      // Check both ends again before publishing the temporary file.
      if (received !== before.size || !sameFile(before, await stat()))
        throw new CopyError(
          "The original changed during transfer. Retry the copy.",
        );
      const current = await this.destination(path);
      if (local && !sameFile(local, await inspect(current)))
        throw new CopyError(
          "Local file changed during transfer. Retry after checking your edits.",
        );
      const latest = this.record.get(path);
      if (
        latest?.sourceTime !== row?.sourceTime ||
        latest?.digest !== row?.digest
      )
        throw new CopyError(
          "Offline copy changed during transfer. Retry the copy.",
        );
      signal.throwIfAborted();
      if (local) {
        await rename(temp, file);
      } else {
        // Exclusive publication protects files created during a long copy.
        await link(temp, file);
      }
      this.db
        .prepare(
          "INSERT OR REPLACE INTO copies(path,size,sourceTime,digest) VALUES(?,?,?,?)",
        )
        .run(path, received, before.mtimeMs, hash.digest("hex"));
      this.revision++;
    } finally {
      await unlink(temp).catch(() => {});
    }
  }
}
