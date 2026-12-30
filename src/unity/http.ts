import type { IncomingMessage, ServerResponse } from "node:http";
import type { Catalog } from "../catalog";
import type { Library } from "../library";
import { extension } from "../formats";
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
    if (req.method === "POST") throw new UnityError("Unsupported method.", 405);
    if (params.has("preview")) {
      const image = catalog.unity.image(
        library.id,
        path,
        params.get("version") ?? "",
        params.get("preview")!,
      );
      if (!image) throw new UnityError("Preview unavailable.", 404);
      res
        .writeHead(200, {
          "Content-Type": "image/png",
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
    const failure =
      error instanceof UnityError
        ? error
        : new UnityError(
            "Cannot read this Unity package. Check that it is a complete .unitypackage file.",
          );
    res
      .writeHead(failure.status, {
        "Content-Type": "text/plain; charset=utf-8",
      })
      .end(failure.message);
  }
}
