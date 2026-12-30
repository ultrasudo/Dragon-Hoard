import type { IncomingMessage, ServerResponse } from "node:http";
import type { Catalog } from "../catalog";
import type { Library } from "../library";
import { extension } from "../formats";
import { json } from "node:stream/consumers";
import { PackError } from "../packs";
import { extractPack } from "./extract";
import { packageCover } from "./cover";
import { UnityError } from "./package";

export async function serveUnity(
  req: IncomingMessage,
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  const path = params.get("path") ?? "";
  try {
    if (extension(path) !== "unitypackage")
      throw new UnityError("Choose a Unity package.");
    if (params.get("id") !== library.id)
      throw new UnityError("Library changed. Refresh to continue.", 409);
    if (req.method === "POST") {
      if (req.headers["x-hoard-library"] !== library.id)
        throw new UnityError("Library changed. Refresh to continue.", 409);
      const size = Number(req.headers["content-length"]);
      if (
        req.headers["content-type"] !== "application/json" ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > 2 * 1024 ** 2
      )
        throw new UnityError("Invalid extraction request.");
      const options = await json(req).catch(() => undefined);
      if (!options || typeof options !== "object")
        throw new UnityError("Invalid extraction request.");
      const result = await extractPack(library, catalog, path, options, signal);
      res
        .writeHead(201, { "Content-Type": "application/json" })
        .end(JSON.stringify(result));
      return;
    }
    if (params.has("preview")) {
      const key = params.get("preview")!;
      const image = catalog.unity.image(
        library.id,
        path,
        params.get("version") ?? "",
        key,
      );
      if (!image) throw new UnityError("Preview unavailable.", 404);
      res
        .writeHead(200, {
          "Content-Type": key === packageCover ? "image/webp" : "image/png",
          "Content-Length": image.length,
        })
        .end(image);
      return;
    }
    const result = await catalog.unity.inspect(library, path, signal);
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(result));
  } catch (error) {
    if (signal.aborted) return;
    const failure = describeError(error, req.method === "POST");
    res
      .writeHead(failure.status, {
        "Content-Type": "text/plain; charset=utf-8",
      })
      .end(failure.message);
  }
}

function describeError(error: unknown, extracting: boolean) {
  if (error instanceof UnityError) return error;
  if (error instanceof PackError) return new UnityError(error.message, 409);
  if (!extracting)
    return new UnityError(
      "Cannot read this Unity package. Check that it is a complete .unitypackage file.",
    );
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS")
    return new UnityError(
      "Enable write access to this library to extract a pack.",
      403,
    );
  if (code === "ENOSPC" || code === "EDQUOT")
    return new UnityError(
      "There is not enough free space in the library.",
      507,
    );
  if (code === "EEXIST" || code === "ENOTEMPTY" || code === "ENOTDIR")
    return new UnityError(
      "Conflicting file or folder names. Nothing was extracted.",
      409,
    );
  return new UnityError(
    "Could not extract the package. Check the drive and reopen the package.",
    500,
  );
}
