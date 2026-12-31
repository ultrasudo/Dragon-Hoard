import { randomUUID } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  unlink,
} from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import type { InboxFile } from "./inboxFiles";
import { validLibraryName } from "./library";
import { readTextureSize } from "./textureSize";

interface Candidate extends InboxFile {
  stamp: string;
  since: number;
}

const incomplete = [
  ".crdownload",
  ".part",
  ".partial",
  ".download",
  ".aria2",
  ".tmp",
  ".!qb",
];

function pendingNames(names: string[]) {
  const active = new Set<string>();
  for (const name of names) {
    const key = name.toLowerCase();
    const suffix = incomplete.find((s) => key.endsWith(s));
    if (suffix) active.add(key.slice(0, -suffix.length));
  }
  return active;
}

export function supportedDownload(name: string) {
  return (
    validLibraryName(name) &&
    !incomplete.some((suffix) => name.toLowerCase().endsWith(suffix)) &&
    !/^Dragon-Hoard-check-[0-9a-f-]+\.txt$/i.test(name) &&
    !/\.preview\.(png|webp|jpe?g)$/i.test(name)
  );
}

// The desktop never scans the user's local Downloads directory. The inbox
// lives on the mounted drive, outside the visible catalog.
export class NetworkInbox {
  readonly folder: string;
  private candidates = new Map<string, Candidate>();
  constructor(directory: string) {
    this.folder = join(directory, ".dragon-hoard-downloads");
  }

  async checkFolder() {
    if (!(await lstat(this.folder)).isDirectory())
      throw new Error("Invalid inbox");
  }

  private async inspect(name: string) {
    const stat = await lstat(join(this.folder, name));
    if (!stat.isFile()) return;
    return {
      size: stat.size,
      stamp: [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join("/"),
    };
  }

  async list() {
    await mkdir(this.folder).catch((error) => {
      if (error.code !== "EEXIST") throw error;
    });
    await this.checkFolder();
    const names = await readdir(this.folder);
    const active = pendingNames(names);
    const next = new Map<string, Candidate>();
    const files: InboxFile[] = [];
    let pending = 0;
    for (const name of names) {
      if (!supportedDownload(name) || active.has(name.toLowerCase())) continue;
      const info = await this.inspect(name).catch(() => undefined);
      if (!info) continue;
      const previous = this.candidates.get(name);
      const candidate: Candidate =
        previous?.stamp === info.stamp
          ? previous
          : { ...info, name, since: Date.now(), inboxToken: randomUUID() };
      next.set(name, candidate);
      if (Date.now() - candidate.since < 1500) {
        pending++;
        continue;
      }
      // The inbox polls repeatedly. Check a completed file only once per stamp.
      if (!("dimensions" in candidate)) {
        candidate.dimensions = await readTextureSize(
          name,
          async (limit, offset) => {
            const handle = await open(
              join(this.folder, name),
              constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
            );
            try {
              const header = Buffer.alloc(Math.min(limit, candidate.size));
              const { bytesRead } = await handle.read(header, {
                position: offset,
              });
              return header.subarray(0, bytesRead);
            } finally {
              await handle.close();
            }
          },
        );
      }
      files.push({
        name,
        size: candidate.size,
        inboxToken: candidate.inboxToken,
        dimensions: candidate.dimensions,
      });
    }
    this.candidates = next;
    return { folder: this.folder, files, pending };
  }

  // Resolve only tokens issued for completed files on this drive. A changed
  // download invalidates its earlier selection, even when the name is reused.
  async copy(token: string, destination: string) {
    const file = [...this.candidates.values()].find(
      (f) => f.inboxToken === token,
    );
    if (!file || Date.now() - file.since < 1500)
      throw new Error("Unknown download");
    const unchanged = async () => {
      await this.checkFolder();
      // A browser can resume the download after the review dialog opens,
      // leaving the old file untouched beside its temporary replacement.
      const active = pendingNames(await readdir(this.folder));
      return (
        !active.has(file.name.toLowerCase()) &&
        this.candidates.get(file.name)?.inboxToken === token &&
        (await this.inspect(file.name))?.stamp === file.stamp
      );
    };
    if (!(await unchanged())) throw new Error("Download changed");
    const source = join(this.folder, file.name);
    await copyFile(source, destination, constants.COPYFILE_EXCL);
    if (!(await unchanged())) throw new Error("Download changed");
    // Remove the staging copy only after the complete asset has been published.
    return async () => {
      if (await unchanged()) {
        await unlink(source);
        this.candidates.delete(file.name);
      }
    };
  }
}
