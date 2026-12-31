import { isArchive } from "./formats";
import { manifestHeader } from "./assetFiles";
import { importBundle, ImportError } from "./importBundle";
import { constants } from "node:fs";
import { copyFile, link, open, unlink } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { occupied, type Library } from "./library";
import type { Catalog } from "./catalog";
import { metadataSuffix } from "./assetDetails";

export async function publishFile(temp: string, target: string) {
  try {
    await link(temp, target);
  } catch (error) {
    // Some SMB shares do not support hard links.
    if (
      !["ENOTSUP", "EOPNOTSUPP", "EPERM", "ENOSYS"].includes(
        (error as NodeJS.ErrnoException).code ?? "",
      )
    )
      throw error;
    await copyFile(temp, target, constants.COPYFILE_EXCL);
  }
}

// Stage in the destination directory so a failed transfer never appears in
// a scan. Both publication methods refuse an existing file or link.
async function receive(
  req: IncomingMessage,
  root: string,
  target: string,
  size: number,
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
    await publishFile(temp, target);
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
      await receive(req, await library.resolve(""), target, size);
    }
    // The original is already safely published. An unsupported or encrypted
    // archive remains a usable library file, with details in the inspector.
    if (isArchive(name))
      await catalog.archives.inspect(library, path, signal).catch(() => {});
    catalog.invalidate(library);
    res
      .writeHead(201, { "Content-Type": "application/json" })
      .end(JSON.stringify({ path }));
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof ImportError) {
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
