import { mkdtemp, rename, rm } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, join } from "node:path";
import { json } from "node:stream/consumers";
import type { Catalog } from "../catalog";
import { isArchive } from "../formats";
import { occupied, validLibraryName, type Library } from "../library";
import { PackError } from "../packs";
import { writeSidecar } from "../sidecar";
import { unrealProject } from "../unreal";
import { ArchiveError, unpackArchive } from "./reader";

async function extract(
  library: Library,
  catalog: Catalog,
  path: string,
  owner: string,
  options: { name?: unknown; version?: unknown },
  signal: AbortSignal,
) {
  const name =
    typeof options?.name === "string" ? options.name.trim().normalize() : "";
  const version = options?.version;
  if (!validLibraryName(name) || name.length > 100)
    throw new ArchiveError("Choose a valid folder name up to 100 characters.");
  const summary = await catalog.archives.inspect(library, path, signal);
  if (version !== summary.version)
    throw new ArchiveError(
      "The archive changed. Reopen it before extracting.",
      409,
    );
  const target = join(library.directory, name);
  async function checkTarget() {
    if (await occupied(target))
      throw new ArchiveError(
        "That file or folder already exists. Choose another name.",
        409,
      );
    catalog.packs.checkAvailable(library.id, name, name);
  }
  await checkTarget();
  const file = await library.assertFile(path);
  const stage = await mkdtemp(join(library.directory, ".hoard-archive-"));
  let published = false;
  try {
    const members = await unpackArchive(file, stage, version, signal);
    const credits = catalog.metadata.creditsForCopy(library.id, owner);
    if (credits)
      for (const item of members) {
        if (unrealProject(item.path))
          await writeSidecar(join(stage, item.path), credits, null);
      }
    await checkTarget();
    signal.throwIfAborted();
    await rename(stage, target);
    published = true;
    catalog.invalidate(library);
    // The pack is folder-backed. One member is enough to establish that
    // the new folder exists without rescanning a large share here.
    const first = members[0].path;
    try {
      const pack = catalog.packs.change(
        library.id,
        [{ path: name + "/" + first, name: basename(first) }],
        {
          action: "save",
          name,
          folder: name,
          paths: [],
        },
      );
      return { pack, count: members.length };
    } catch {
      throw new ArchiveError(
        "Files extracted to " +
          name +
          ". Refresh and link this folder to a pack.",
        500,
      );
    }
  } finally {
    if (!published) await rm(stage, { recursive: true, force: true });
  }
}

export async function serveArchive(
  req: IncomingMessage,
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  const path = params.get("path") ?? "";
  try {
    if (
      params.get("id") !== library.id ||
      (req.method === "POST" && req.headers["x-hoard-library"] !== library.id)
    )
      throw new ArchiveError("Library changed. Refresh to continue.", 409);
    if (!isArchive(path))
      throw new ArchiveError("Choose a ZIP, RAR or 7Z archive.");
    const { entries } = await catalog.scan(library);
    const owner = entries.find(
      (entry) => entry.path === path || entry.files?.formats.includes(path),
    );
    if (!owner) throw new ArchiveError("Archive is not in this library.", 404);
    if (req.method === "GET") {
      const summary = await catalog.archives.inspect(library, path, signal);
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(summary));
      return;
    }
    const size = Number(req.headers["content-length"]);
    if (
      req.method !== "POST" ||
      req.headers["content-type"] !== "application/json" ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > 4096
    )
      throw new ArchiveError("Invalid extraction request.");
    const options = await json(req).catch(() => null);
    if (!options || typeof options !== "object")
      throw new ArchiveError("Invalid extraction request.");
    const result = await extract(
      library,
      catalog,
      path,
      owner.path,
      options,
      signal,
    );
    res
      .writeHead(201, { "Content-Type": "application/json" })
      .end(JSON.stringify(result));
  } catch (error) {
    if (signal.aborted) return;
    const failure = describeError(error);
    res
      .writeHead(failure.status, {
        "Content-Type": "text/plain; charset=utf-8",
      })
      .end(failure.message);
  }
}

function describeError(error: unknown) {
  if (error instanceof ArchiveError) return error;
  if (error instanceof PackError) return new ArchiveError(error.message, 409);
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    return new ArchiveError(
      "Check library permissions. Extraction needs write access.",
      403,
    );
  if (code === "ENOSPC" || code === "EDQUOT")
    return new ArchiveError("Not enough free space in the library.", 507);
  if (code === "EEXIST" || code === "ENOTEMPTY")
    return new ArchiveError("Conflicting paths. Choose a new folder.", 409);
  return new ArchiveError(
    "Cannot read the archive. Check that the drive and original file are available.",
    500,
  );
}
