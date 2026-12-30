import { basename } from "node:path";
import type { ReadEntry } from "tar/core";
import { maxUploadBytes } from "../limits";
import { preparePreview } from "../thumbnails";
import type { UnityItem } from "./package";

// Reserved cache key. Asset preview keys are always 32 hexadecimal digits.
export const packageCover = "package.webp";

const maxAttempts = 12;
const names = [
  "cover",
  "thumbnail",
  "preview",
  "artwork",
  "banner",
  "icon",
  "package",
  "folder",
  "front",
];

function rank(name: string, stem: string) {
  const match = /^\.?([^/]+)\.(png|jpe?g|webp)$/i.exec(name);
  if (!match) return Infinity;
  const base = match[1].toLowerCase();
  if (base === stem) return 0;
  const index = names.indexOf(
    base.replace(/^(?:package|pack)[ ._-]?/, "") || base,
  );
  return index < 0 ? Infinity : index + 1;
}

// A package can carry loose artwork outside its GUID directories. These
// files never become extractable assets or consume individual preview slots.
export class PackageCover {
  private readonly stem: string;
  private best = Infinity;
  private attempts = 0;
  thumbnail?: Uint8Array;

  constructor(
    file: string,
    private signal: AbortSignal,
  ) {
    this.stem = basename(file)
      .toLowerCase()
      .replace(/\.unitypackage$/, "");
  }

  async root(entry: ReadEntry) {
    const name = entry.path
      .replace(/^\.\//, "")
      .replace(/^(?:package|metadata|assetstore)\//i, "");
    await this.consider(rank(name, this.stem), entry);
  }

  async consider(priority: number, entry: ReadEntry | Buffer) {
    if (priority >= this.best || this.attempts >= maxAttempts) return;
    const size = Buffer.isBuffer(entry) ? entry.length : entry.size;
    if (!size || size > maxUploadBytes) return;
    this.attempts++;
    const data = Buffer.isBuffer(entry)
      ? entry
      : Buffer.from((await entry.bytes()).buffer);
    try {
      const { thumb } = await preparePreview(data, this.signal);
      this.thumbnail = thumb;
      this.best = priority;
    } catch {
      // An unreadable cover should not prevent indexing the package.
      this.signal.throwIfAborted();
    }
  }

  async project(items: UnityItem[], previews: Map<string, Buffer>) {
    const missing = new Map<string, number>();
    if (this.thumbnail) return missing;
    const first = items.find((item) => !item.folder);
    const root = first?.path.match(/^Assets\/[^/]+(?=\/)/i)?.[0];
    for (const item of items) {
      if (item.folder) {
        // A common top-level Unity folder can carry the pack's own icon.
        if (
          item.path === root &&
          item.preview &&
          items.every(
            (other) => other.folder || other.path.startsWith(root + "/"),
          )
        ) {
          const preview = previews.get(item.guid);
          if (preview) await this.consider(names.length + 1, preview);
        }
        continue;
      }
      const name = item.path.slice(item.path.lastIndexOf("/") + 1);
      const priority = rank(name, this.stem);
      if (!Number.isFinite(priority)) continue;
      const preview = previews.get(item.guid);
      if (preview) await this.consider(priority, preview);
      if (item.size > 0 && item.size <= maxUploadBytes && priority < this.best)
        missing.set(item.guid, priority);
    }
    if (this.attempts >= maxAttempts) missing.clear();
    for (const [guid, priority] of missing)
      if (priority >= this.best) missing.delete(guid);
    return missing;
  }
}
