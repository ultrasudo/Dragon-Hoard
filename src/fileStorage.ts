import { pipeline } from "node:stream/promises";
import type { Catalog } from "./catalog";
import type { Library } from "./library";
import { basename, dirname } from "node:path";
import { createHash } from "node:crypto";
import { constants, createReadStream, createWriteStream } from "node:fs";
import { copyFile, link, lstat, mkdir, unlink } from "node:fs/promises";

export async function digest(
  file: string | AsyncIterable<Uint8Array>,
  signal: AbortSignal,
) {
  const hash = createHash("sha256");
  const stream =
    typeof file === "string" ? createReadStream(file, { signal }) : file;
  for await (const block of stream) hash.update(block);
  return hash.digest("hex");
}

export async function publishFile(temp: string, target: string) {
  try {
    await link(temp, target);
  } catch (error) {
    // Some SMB shares do not support hard links.
    if (
      !["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS", "EXDEV", "EMLINK"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      throw error;
    await copyFile(temp, target, constants.COPYFILE_EXCL);
  }
}

export class ImportError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

// Only indexed license attachments are eligible. A matching filename alone
// says nothing about the terms, so compare equal-sized uploads by content.
export async function matchingLicense(
  library: Library,
  catalog: Catalog,
  target: string,
  staged: string,
  asset: string | undefined,
  signal: AbortSignal,
) {
  // File Station has no hard-link operation. Only fetch an explicitly
  // selected document, never download the entire license collection.
  if (library.synology && !asset) return;
  const { entries } = await catalog.scan(library);
  const paths = new Set<string>();
  for (const entry of entries) {
    const path = entry.files?.licenseFile;
    if (path) paths.add(path);
  }
  let input = staged;
  let selected: string | undefined;
  if (asset) {
    const path = entries.find((entry) => entry.path === asset)?.files
      ?.licenseFile;
    if (library.synology && path && basename(path) === basename(target))
      return { path };
    const source =
      path && basename(path) === basename(target)
        ? await library.assertFile(path).catch(() => undefined)
        : undefined;
    if (!source || !path)
      throw new ImportError(
        "That license is no longer available. Choose another file or refresh the library.",
        409,
      );
    selected = path;
    if (!paths.has(target) || target === path) return { path };
    // Two loose assets may already have a document at the same destination.
    input = source;
    paths.clear();
    paths.add(target);
  }
  if (!paths.size) return;
  const { size } = await lstat(input);
  let hash: string | undefined;
  const candidates = paths.delete(target) ? [target, ...paths] : paths;
  for (const path of candidates) {
    signal.throwIfAborted();
    const source = await library.assertFile(path).catch(() => undefined);
    if (!source || (await lstat(source).catch(() => undefined))?.size !== size)
      continue;
    hash ??= await digest(input, signal);
    if ((await digest(source, signal).catch(() => undefined)) === hash)
      return { path, hash };
  }
  if (selected) return { path: selected };
}

export interface LicenseMatch {
  path: string;
  hash?: string;
}

// Recheck the published bytes if the match was automatic. The source may
// have changed while waiting for the asset lock on a network drive.
export async function stageLicense(
  library: Library,
  match: LicenseMatch,
  staged: string,
  signal: AbortSignal,
) {
  if (library.synology) {
    const { size } = await library.synology.stat(match.path, signal);
    await mkdir(dirname(staged), { recursive: true });
    await pipeline(
      await library.synology.open(match.path, signal),
      createWriteStream(staged, { flags: "wx" }),
      { signal },
    );
    if ((await lstat(staged)).size !== size)
      throw new ImportError("Incomplete license file. Try again.", 409);
    return;
  }
  const source = await library.assertFile(match.path);
  if (match.hash) await unlink(staged);
  else await mkdir(dirname(staged), { recursive: true });
  await publishFile(source, staged);
  if (match.hash && (await digest(staged, signal)) !== match.hash)
    throw new ImportError(
      "The matching license changed. Please try again.",
      409,
    );
}
