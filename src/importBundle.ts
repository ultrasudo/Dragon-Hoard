import { setFile } from "./materialLayout";
import { checkUnrealPaths } from "./unrealImport";
import { ImportError, matchingLicense, stageLicense } from "./fileStorage";
import { mkdir, mkdtemp, open, readFile, rename, rm } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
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
import { readCredits, writeSidecar, type PortableMetadata } from "./sidecar";
import { preparePreview } from "./thumbnails";
import { checkVideoFile } from "./video";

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
      ...readCredits(value),
      files: value.files,
    };
    const set = metadata.files?.model?.materialSet;
    const primary = set ? setFile(set, name) : name;
    const paths = assetPaths(primary, value.files);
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
    const ordered = [primary, ...companions(paths), ...members];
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
      checkPreviewSize(file.path, file.size);
    }
    return { metadata, files, licenseFrom, primary };
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(
      "Check the credits, file paths, materials and preview types. Remove any duplicates.",
    );
  }
}

export function checkPreviewSize(path: string, size: number) {
  const limit = videoTypes.includes(mediaType(path))
    ? maxVideoBytes
    : maxUploadBytes;
  if (!size || size > limit)
    throw new ImportError("Invalid preview size for " + path + ".");
}

export async function checkPreview(
  path: string,
  file: string,
  signal: AbortSignal,
) {
  try {
    const type = mediaType(path);
    if (videoTypes.includes(type)) await checkVideoFile(file, type);
    else await preparePreview(await readFile(file), signal);
  } catch {
    signal.throwIfAborted();
    throw new ImportError("Cannot read " + path + ". Choose another preview.");
  }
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
  if (
    !Number.isSafeInteger(prefix) ||
    prefix <= 0 ||
    prefix > manifestLimit(name) ||
    prefix > size
  )
    throw new ImportError("Invalid import details.");
  const input = reader(req);
  const chunks: Buffer[] = [];
  for await (const part of input.take(prefix)) chunks.push(part);
  const { metadata, files, licenseFrom, primary } = parseManifest(
    Buffer.concat(chunks).toString("utf8"),
    name,
    size - prefix,
  );
  const folder = metadata.files?.model?.primaryMap?.name ?? assetFolder(name);
  if (!validLibraryName(folder))
    throw new ImportError(
      "Choose a file name that can also name the asset folder.",
    );
  const target = join(library.directory, folder);
  async function checkTarget() {
    if (await occupied(target))
      throw new ImportError(
        "That folder or file already exists. Choose another name.",
        409,
      );
  }
  if (!library.synology) await checkTarget();
  const stage = await mkdtemp(join(library.directory, ".hoard-import-"));
  let published = false;
  const moved: (() => Promise<void>)[] = [];
  try {
    for (const file of files) {
      signal.throwIfAborted();
      const dest = join(stage, file.path);
      const slash = file.path.lastIndexOf("/");
      if (slash !== -1)
        await mkdir(join(stage, file.path.slice(0, slash)), {
          recursive: true,
        });
      if (file.token) {
        if (!library.drive || library.synology)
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
    if (metadata.files?.licenseFile) {
      const staged = join(stage, "License", metadata.files.licenseFile);
      const match = await matchingLicense(
        library,
        catalog,
        folder + "/License/" + metadata.files.licenseFile,
        staged,
        licenseFrom,
        signal,
      );
      if (match) await stageLicense(library, match, staged, signal);
    }
    await writeSidecar(join(stage, primary), metadata, null);
    if (library.synology) {
      await library.synology.publish(stage, folder, true, signal);
      return folder + "/" + primary;
    }
    await checkTarget();
    signal.throwIfAborted();
    await rename(stage, target);
    published = true;
    for (const finish of moved)
      await finish().catch(() =>
        console.warn("Original kept in the network inbox."),
      );
    return folder + "/" + primary;
  } finally {
    if (!published) await rm(stage, { recursive: true, force: true });
  }
}
