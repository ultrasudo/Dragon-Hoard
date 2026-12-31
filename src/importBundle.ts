import { checkUnrealPaths } from "./unrealImport";
import { constants } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { basename, join } from "node:path";
import { creatorLimit, licenseLimit, sourceLimit } from "./assetDetails";
import {
  assetFolder,
  assetPaths,
  checkFiles,
  companions,
  manifestLimit,
} from "./assetFiles";
import type { Catalog } from "./catalog";
import { videoTypes } from "./artwork";
import { mediaType } from "./formats";
import { occupied, validLibraryName, type Library } from "./library";
import { maxUploadBytes, maxVideoBytes } from "./limits";
import { field, writeSidecar, type PortableMetadata } from "./sidecar";
import { preparePreview } from "./thumbnails";
import { checkVideoFile } from "./video";

export class ImportError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

// A request chunk can span multiple files. Pass bounded slices through to
// the filesystem, retaining only the remainder of the current chunk.
export function reader(req: IncomingMessage) {
  const stream = req[Symbol.asyncIterator]();
  let pending: Buffer = Buffer.alloc(0);
  async function* take(size: number) {
    while (size > 0) {
      if (!pending.length) {
        const next = await stream.next();
        if (next.done) throw new ImportError("Incomplete import.");
        pending = next.value;
      }
      const part = pending.subarray(0, size);
      pending = pending.subarray(part.length);
      size -= part.length;
      yield part;
    }
  }
  async function finish() {
    if (pending.length || !(await stream.next()).done || !req.complete)
      throw new ImportError("Unexpected upload length.");
  }
  return { take, finish };
}

function parseManifest(text: string, name: string, size: number) {
  try {
    const value = JSON.parse(text);
    checkFiles(value.files, validLibraryName, name);
    const metadata: PortableMetadata = {
      version: 1,
      tags: [],
      creator: field(value.creator, creatorLimit),
      source: field(value.source, sourceLimit),
      license: field(value.license, licenseLimit) || undefined,
      files: value.files,
    };
    const paths = assetPaths(name, value.files);
    if (
      companions(paths).some(
        (path) => path.split("/")[0].toLowerCase() === name.toLowerCase(),
      )
    )
      throw new ImportError(
        "Rename the main file to avoid a conflict with an attachment folder.",
      );
    const licenseFrom: unknown = value.licenseFrom;
    if (licenseFrom !== undefined) {
      if (typeof licenseFrom !== "string" || !licenseFrom || !paths.licenseFile)
        throw new ImportError("Choose an attached license file.");
      delete paths.licenseFile;
    }
    const members = checkUnrealPaths(
      name,
      value.unreal ?? [],
      validLibraryName,
    );
    const ordered = [name, ...companions(paths), ...members];
    const sizes: number[] = value.sizes;
    if (
      !Array.isArray(sizes) ||
      sizes.length !== ordered.length ||
      sizes.some((n) => !Number.isSafeInteger(n) || n < 0) ||
      sizes.reduce((a, b) => a + b, 0) !== size
    )
      throw new ImportError("File sizes do not match this import.");
    if (
      value.files.formats.some(
        (file: string) =>
          file.normalize().toLowerCase() === name.normalize().toLowerCase(),
      )
    )
      throw new ImportError("Remove the main file from other formats.");
    const downloads: (string | null)[] | undefined = value.downloads;
    if (
      downloads !== undefined &&
      (!Array.isArray(downloads) ||
        downloads.length !== ordered.length ||
        downloads.some(
          (id, i) =>
            id !== null && (typeof id !== "string" || !id || sizes[i] !== 0),
        ) ||
        new Set(downloads.filter(Boolean)).size !==
          downloads.filter(Boolean).length)
    )
      throw new ImportError("Invalid network download selection.");
    const files = ordered.map((path, index) => ({
      path,
      size: sizes[index],
      token: downloads?.[index],
    }));
    for (const file of files) {
      if (!file.path.startsWith("Previews/")) continue;
      const limit = videoTypes.includes(mediaType(file.path))
        ? maxVideoBytes
        : maxUploadBytes;
      if (!file.size || file.size > limit)
        throw new ImportError("Invalid preview size for " + file.path + ".");
    }
    return { metadata, files, licenseFrom };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(
      "Check the credits, file paths, materials and preview types. Remove any duplicates.",
    );
  }
}

async function checkPreview(path: string, file: string, signal: AbortSignal) {
  try {
    const type = mediaType(path);
    if (videoTypes.includes(type)) await checkVideoFile(file, type);
    else await preparePreview(await readFile(file), signal);
  } catch {
    signal.throwIfAborted();
    throw new ImportError("Cannot read " + path + ". Choose another preview.");
  }
}

async function copyLicense(
  library: Library,
  catalog: Catalog,
  asset: string,
  name: string,
  stage: string,
) {
  // Look up the attachment on the indexed asset. Never use a client path
  // to read an arbitrary file, or copy a potentially edited offline version.
  const { entries } = await catalog.scan(library);
  const path = entries.find((entry) => entry.path === asset)?.files
    ?.licenseFile;
  const unavailable = new ImportError(
    "That license is no longer available. Choose another file or refresh the library.",
    409,
  );
  if (!path || basename(path) !== name) throw unavailable;
  const source = await library.assertFile(path).catch(() => undefined);
  if (!source) throw unavailable;
  const directory = join(stage, "License");
  await mkdir(directory);
  await copyFile(source, join(directory, name), constants.COPYFILE_EXCL);
}

export async function importBundle(
  req: IncomingMessage,
  library: Library,
  catalog: Catalog,
  name: string,
  size: number,
  prefix: number,
  signal: AbortSignal,
) {
  const folder = assetFolder(name);
  if (!validLibraryName(folder))
    throw new ImportError(
      "Choose a file name that can also name the asset folder.",
    );
  if (
    !Number.isSafeInteger(prefix) ||
    prefix <= 0 ||
    prefix > manifestLimit(name) ||
    prefix > size
  )
    throw new ImportError("Invalid import details.");
  const target = join(library.directory, folder);
  async function checkTarget() {
    if (await occupied(target))
      throw new ImportError(
        "That folder or file already exists. Choose another name.",
        409,
      );
  }
  await checkTarget();
  const input = reader(req);
  const chunks: Buffer[] = [];
  for await (const part of input.take(prefix)) chunks.push(part);
  const { metadata, files, licenseFrom } = parseManifest(
    Buffer.concat(chunks).toString("utf8"),
    name,
    size - prefix,
  );
  const stage = await mkdtemp(join(library.directory, ".hoard-import-"));
  let published = false;
  const moved: (() => Promise<void>)[] = [];
  try {
    if (licenseFrom && metadata.files?.licenseFile)
      await copyLicense(
        library,
        catalog,
        licenseFrom,
        metadata.files.licenseFile,
        stage,
      );
    for (const file of files) {
      signal.throwIfAborted();
      const dest = join(stage, file.path);
      const slash = file.path.lastIndexOf("/");
      if (slash !== -1)
        await mkdir(join(stage, file.path.slice(0, slash)), {
          recursive: true,
        });
      if (file.token) {
        if (!library.drive)
          throw new ImportError("Select a network drive first.");
        try {
          moved.push(await library.drive.inbox.copy(file.token, dest));
        } catch {
          throw new ImportError(
            "A download changed or could not be copied. Check the network drive and reselect the files.",
            409,
          );
        }
        continue;
      }
      const handle = await open(dest, "wx");
      try {
        await handle.writeFile(input.take(file.size));
        await handle.sync();
      } finally {
        await handle.close();
      }
      if (file.path.startsWith("Previews/"))
        await checkPreview(file.path, dest, signal);
    }
    await input.finish();
    await writeSidecar(join(stage, name), metadata, null);
    await checkTarget();
    signal.throwIfAborted();
    await rename(stage, target);
    published = true;
    for (const finish of moved)
      await finish().catch(() =>
        console.warn("Original kept in the network inbox."),
      );
    return folder + "/" + name;
  } finally {
    if (!published) await rm(stage, { recursive: true, force: true });
  }
}
