import { SynologyError } from "./synology";
import { isArchive } from "./formats";
import { manifestHeader } from "./assetFiles";
import { importBundle } from "./importBundle";
import { ImportError, publishFile } from "./fileStorage";
import { mkdir, open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { occupied, type Library } from "./library";
import type { Catalog } from "./catalog";
import { metadataSuffix } from "./assetDetails";

// Stage in the destination directory so a failed transfer never appears in
// a scan. Both publication methods refuse an existing file or link.
async function receive(
  req: IncomingMessage,
  root: string,
  size: number,
  publish: (temp: string) => Promise<void>,
) {
  const temp = join(root, ".hoard-" + randomUUID() + ".tmp");
  const handle = await open(temp, "wx");
  try {
    try {
      await handle.writeFile(req);
      if (!req.complete || (await handle.stat()).size !== size)
        throw new Error("Incomplete transfer");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await publish(temp);
  } finally {
    await unlink(temp).catch(() =>
      console.warn("Could not remove temporary import", temp),
    );
  }
}

export async function importAsset(
  req: IncomingMessage,
  res: ServerResponse,
  library: Library,
  catalog: Catalog,
  name: string,
  signal: AbortSignal,
) {
  if (req.headers["x-hoard-library"] !== library.id) {
    res.writeHead(409).end("Library changed. Refresh before importing.");
    return;
  }
  const size = Number(req.headers["content-length"]);
  const target = library.importTarget(name);
  if (!target || !Number.isSafeInteger(size) || size < 0) {
    res
      .writeHead(400)
      .end("Choose a valid file name without folders or reserved suffixes.");
    return;
  }
  try {
    const remote = library.synology;
    if (remote)
      await mkdir(library.directory, { recursive: true, mode: 0o700 });
    const manifest = req.headers[manifestHeader];
    let path = name;
    if (manifest !== undefined) {
      path = await importBundle(
        req,
        library,
        catalog,
        name,
        size,
        Number(manifest),
        signal,
      );
    } else if (remote) {
      await receive(req, library.directory, size, (temp) =>
        remote.publish(temp, name, false, signal),
      );
    } else {
      if (
        (await occupied(target)) ||
        (await occupied(target + metadataSuffix))
      ) {
        res
          .writeHead(409)
          .end(
            "A file or its metadata already exists. Choose a different name.",
          );
        return;
      }
      await receive(req, await library.resolve(""), size, (temp) =>
        publishFile(temp, target),
      );
    }
    // The original is already safely published. An unsupported or encrypted
    // archive remains a usable library file, with details in the inspector.
    if (!remote && isArchive(name))
      await catalog.archives.inspect(library, path, signal).catch(() => {});
    catalog.invalidate(library);
    res
      .writeHead(201, { "Content-Type": "application/json" })
      .end(JSON.stringify({ path }));
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof ImportError || error instanceof SynologyError) {
      res.writeHead(error.status).end(error.message);
      return;
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "ENOTEMPTY")
      res.writeHead(409).end("File already exists. Choose a different name.");
    else if (code === "EROFS" || code === "EACCES" || code === "EPERM")
      res
        .writeHead(403)
        .end("This library is read-only. Enable write access to import files.");
    else
      res
        .writeHead(500)
        .end("Import failed. Check available space and folder permissions.");
  }
}
