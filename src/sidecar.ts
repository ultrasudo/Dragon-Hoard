import { checkFiles, type AssetFiles } from "./assetFiles";
import { validLibraryName } from "./library";
import { randomUUID, createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import {
  creatorLimit,
  licenseLimit,
  sourceLimit,
  metadataSuffix,
  normalizeTag,
} from "./assetDetails";

export const maxSidecarBytes = 256 * 1024;

export interface PortableMetadata {
  version: 1;
  source: string;
  creator: string;
  tags: string[];
  license?: string;
  files?: AssetFiles;
}

export class MetadataError extends Error {}
export class SidecarConflict extends Error {}
export class SidecarRecoveryError extends Error {}

export function field(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\x00-\x1f]/.test(value)
  )
    throw new MetadataError("Invalid source, creator or license.");
  return value.trim();
}

export function readCredits(value: Record<string, unknown>) {
  return {
    creator: field(value.creator, creatorLimit),
    source: field(value.source, sourceLimit),
    license: field(value.license, licenseLimit) || undefined,
  };
}

function parse(text: string, primary: string): PortableMetadata {
  const value = JSON.parse(text);
  if (
    value?.version !== 1 ||
    !Array.isArray(value.tags) ||
    Object.keys(value).some(
      (key) =>
        !["source", "creator", "version", "tags", "license", "files"].includes(
          key,
        ),
    )
  )
    throw new SidecarConflict();
  if (value.files !== undefined)
    checkFiles(value.files, validLibraryName, primary);
  return {
    version: 1,
    files: value.files,
    source: field(value.source, sourceLimit),
    creator: field(value.creator, creatorLimit),
    license:
      value.license === undefined ? "" : field(value.license, licenseLimit),
    tags: [...new Set<string>(value.tags.map(normalizeTag))].sort(),
  };
}

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export function decodeSidecar(data: Uint8Array, primary: string) {
  if (data.byteLength > maxSidecarBytes) throw new SidecarConflict();
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  return { metadata: parse(text, primary), digest: digest(text) };
}

// Callers resolve and validate the asset path first. Never follow a
// metadata symlink or overwrite an unknown file occupying this name.
export async function readSidecar(asset: string) {
  const file = asset + metadataSuffix;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > maxSidecarBytes)
      throw new SidecarConflict();
    const handle = await open(
      file,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const data = Buffer.alloc(info.size + 1);
      const { bytesRead } = await handle.read(data);
      if (bytesRead !== info.size) throw new SidecarConflict();
      const bytes = data.subarray(0, bytesRead);
      return { ...decodeSidecar(bytes, basename(asset)), bytes };
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new SidecarConflict();
  }
}

export async function withAssetLock<T>(asset: string, work: () => Promise<T>) {
  const folder = dirname(asset);
  // mkdir is atomic across cooperating clients on a shared filesystem.
  // Protect the comparison AND rename, including the first write with no sidecar.
  const lock = join(folder, "." + basename(asset) + ".hoard-lock");
  try {
    await mkdir(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new SidecarConflict();
    throw error;
  }
  try {
    return await work();
  } finally {
    await rmdir(lock).catch(() =>
      console.warn("Could not release metadata lock", lock),
    );
  }
}

export function writeSidecar(
  asset: string,
  metadata: PortableMetadata,
  previous: string | null,
) {
  // Saving metadata explicitly can recreate a missing sidecar.
  return withAssetLock(asset, () =>
    publishSidecar(asset, metadata, previous, true),
  );
}

// The caller holds the asset lock until the files and JSON agree.
export async function publishSidecar(
  asset: string,
  metadata: PortableMetadata,
  previous: string | null,
  allowMissing = false,
) {
  const text = JSON.stringify(metadata, null, 2) + "\n";
  if (Buffer.byteLength(text) > maxSidecarBytes)
    throw new Error("Metadata too large");
  await replaceSidecar(asset, text, previous, allowMissing);
  return digest(text);
}

// Keep the exact prior bytes, including any user formatting. Only undo our
// own publication, never an intervening change from another writer.
export async function restoreSidecar(
  asset: string,
  published: string,
  original: Uint8Array | undefined,
) {
  try {
    if (original) await replaceSidecar(asset, original, published, false);
    else {
      if ((await readSidecar(asset))?.digest !== published)
        throw new SidecarConflict();
      await unlink(asset + metadataSuffix);
    }
  } catch (cause) {
    throw new SidecarRecoveryError("Could not restore the metadata file.", {
      cause,
    });
  }
}

async function replaceSidecar(
  asset: string,
  data: string | Uint8Array,
  previous: string | null,
  allowMissing: boolean,
) {
  const folder = dirname(asset);
  const temp = join(folder, ".hoard-" + randomUUID() + ".tmp");
  const handle = await open(temp, "wx");
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    const existing = await readSidecar(asset);
    if (
      existing
        ? existing.digest !== previous
        : previous !== null && !allowMissing
    )
      throw new SidecarConflict();
    await rename(temp, asset + metadataSuffix);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}
