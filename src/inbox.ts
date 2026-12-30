import { unrealPackage, unrealPayload, unrealProject } from "./unreal";
import { randomUUID } from "node:crypto";
import { copyFile, lstat, mkdir, readdir, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { assetKind, extension, isArchive } from "./formats";
import type { InboxFile } from "./inboxFiles";
import { validLibraryName } from "./library";

interface Candidate extends InboxFile {
  stamp: string;
  since: number;
}

export function supportedDownload(name: string) {
  return (
    validLibraryName(name) &&
    (unrealPackage(name) ||
      unrealPayload(name) ||
      unrealProject(name) ||
      assetKind(name) === "3D models" ||
      isArchive(name) ||
      [
        "exr",
        "mtl",
        "png",
        "jpg",
        "jpeg",
        "tga",
        "tif",
        "tiff",
        "hdr",
        "dds",
        "webp",
        "sbsar",
        "bin",
      ].includes(extension(name)))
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
    if (!stat.isFile() || !stat.size) return;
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
    const names = new Set(await readdir(this.folder));
    const next = new Map<string, Candidate>();
    const files: InboxFile[] = [];
    let pending = 0;
    for (const name of names) {
      if (!supportedDownload(name)) continue;
      const info = await this.inspect(name).catch(() => undefined);
      if (!info || names.has(name + ".part") || names.has(name + ".crdownload"))
        continue;
      const previous = this.candidates.get(name);
      const candidate =
        previous?.stamp === info.stamp
          ? previous
          : { ...info, name, since: Date.now(), inboxToken: randomUUID() };
      next.set(name, candidate);
      if (Date.now() - candidate.since < 1500) {
        pending++;
        continue;
      }
      files.push({
        name,
        size: candidate.size,
        inboxToken: candidate.inboxToken,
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
      return (await this.inspect(file.name))?.stamp === file.stamp;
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
