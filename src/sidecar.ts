import { randomUUID, createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { creatorLimit, sourceLimit } from "./assetDetails";

export const metadataSuffix = ".dragon-hoard.json";
const maxBytes = 256 * 1024;

export interface PortableMetadata {
  version: 1;
  source: string;
  creator: string;
  tags: string[];
}

export class MetadataError extends Error {}
export class SidecarConflict extends Error {}

export function field(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\x00-\x1f]/.test(value)
  )
    throw new MetadataError("Invalid source or creator.");
  return value.trim();
}

export function normalizeTag(value: string) {
  const tag = value.trim().replace(/^#+/, "").trim().normalize().toLowerCase();
  if (!tag || tag.length > 48 || /[\x00-\x1f,]/.test(tag))
    throw new Error("Invalid tag");
  return tag;
}

function parse(text: string): PortableMetadata {
  const value = JSON.parse(text);
  if (
    value?.version !== 1 ||
    !Array.isArray(value.tags) ||
    Object.keys(value).some(
      (key) => !["source", "creator", "version", "tags"].includes(key),
    )
  )
    throw new SidecarConflict();
  return {
    version: 1,
    source: field(value.source, sourceLimit),
    creator: field(value.creator, creatorLimit),
    tags: [...new Set<string>(value.tags.map(normalizeTag))].sort(),
  };
}

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

// Callers resolve and validate the asset path first. Never follow a
// metadata symlink or overwrite an unknown file occupying this name.
export async function readSidecar(asset: string) {
  const file = asset + metadataSuffix;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > maxBytes) throw new SidecarConflict();
    const handle = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const data = Buffer.alloc(info.size + 1);
      const { bytesRead } = await handle.read(data);
      if (bytesRead !== info.size) throw new SidecarConflict();
      const text = new TextDecoder("utf-8", { fatal: true }).decode(
        data.subarray(0, bytesRead),
      );
      return { metadata: parse(text), digest: digest(text) };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new SidecarConflict();
  }
}

export async function writeSidecar(
  asset: string,
  metadata: PortableMetadata,
  previous: string | null,
) {
  const text = JSON.stringify(metadata, null, 2) + "\n";
  if (Buffer.byteLength(text) > maxBytes) throw new Error("Metadata too large");
  const folder = dirname(asset);
  const temp = join(folder, ".hoard-" + randomUUID() + ".tmp");
  const handle = await open(temp, "wx");
  try {
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const existing = await readSidecar(asset);
    if (existing && existing.digest !== previous) throw new SidecarConflict();
    await rename(temp, asset + metadataSuffix);
    return digest(text);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}
