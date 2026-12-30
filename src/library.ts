import { createHash } from "node:crypto";
import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, join } from "node:path";

export interface Entry {
  name: string;
  path: string;
  folder: boolean;
}
export interface Listing {
  root: string;
  entries: Entry[];
  truncated: boolean;
  skipped: number;
}

function allowed(name: string) {
  return (
    name &&
    !name.startsWith(".") &&
    name !== "@eaDir" &&
    name !== "#recycle" &&
    !/[\\:\0]/.test(name)
  );
}

export class Library {
  readonly id: string;
  private constructor(private directory: string) {
    this.id = createHash("sha256").update(directory).digest("hex");
  }
  async assertFile(path: string) {
    const file = await this.resolve(path);
    if (!(await lstat(file)).isFile()) throw new Error();
    return file;
  }
  scan() {
    return this.list("", "", undefined, true);
  }

  static async open(path: string) {
    const root = await realpath(path);
    if (!(await lstat(root)).isDirectory())
      throw new Error("Expected a folder");
    return new Library(root);
  }

  async resolve(path: string) {
    let file = this.directory;
    if (!path) return file;
    for (const part of path.split("/")) {
      if (!allowed(part)) throw new Error("Invalid name");
      file = join(file, part);
      if ((await lstat(file)).isSymbolicLink())
        throw new Error("Links are excluded");
    }
    return file;
  }

  async list(
    path: string,
    query = "",
    signal?: AbortSignal,
    recursive = false,
  ): Promise<Listing> {
    const search = query.trim().toLowerCase();
    const entries: Entry[] = [];
    const pending = [path];
    let skipped = 0;
    let truncated = false;
    while (pending.length) {
      signal?.throwIfAborted();
      const parent = pending.pop()!;
      try {
        const children = await readdir(await this.resolve(parent), {
          withFileTypes: true,
        });
        for (const child of children) {
          if (!allowed(child.name) || !(child.isFile() || child.isDirectory()))
            continue;
          const relative = parent ? parent + "/" + child.name : child.name;
          if ((recursive || search) && child.isDirectory())
            pending.push(relative);
          if (recursive && child.isDirectory()) continue;
          if (!child.name.toLowerCase().includes(search)) continue;
          if (search && entries.length >= 500) {
            truncated = true;
            break;
          }
          entries.push({
            name: child.name,
            path: relative,
            folder: child.isDirectory(),
          });
        }
      } catch (error) {
        if (parent === path) throw error;
        skipped++;
      }
      if (truncated) break;
    }
    const collator = new Intl.Collator(undefined, {
      numeric: true,
      sensitivity: "base",
    });
    entries.sort(
      (a, b) =>
        Number(b.folder) - Number(a.folder) || collator.compare(a.name, b.name),
    );
    return {
      root: basename(this.directory) || this.directory,
      entries,
      truncated,
      skipped,
    };
  }
}
