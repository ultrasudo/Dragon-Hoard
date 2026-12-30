import { pageSize, maxPreviews, maxUploadBytes, imageLimit } from "./limits";
import { buffer } from "node:stream/consumers";
import { stat, readFile } from "node:fs/promises";
import { assetKind, mediaType } from "./formats";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Library } from "./library";
import type { Catalog } from "./catalog";
import { previewTypes, type PreviewTarget, type PreviewBytes } from "./artwork";
import { preparePreview } from "./thumbnails";

class PreviewError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function checkSize(length: number) {
  if (!Number.isSafeInteger(length) || length <= 0 || length > maxUploadBytes)
    throw new PreviewError(`Choose an image up to ${imageLimit}.`, 413);
}

async function readSelection(req: IncomingMessage, limit: number) {
  if (req.headers["content-type"] !== "application/json")
    throw new PreviewError("Send the selection as JSON.", 415);
  const length = Number(req.headers["content-length"]);
  if (!Number.isSafeInteger(length) || length <= 0 || length > 256 * 1024)
    throw new PreviewError("Invalid selection size.");
  const { paths, hide } = JSON.parse((await buffer(req)).toString());
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    paths.length > limit ||
    new Set(paths).size !== paths.length ||
    paths.some((path) => typeof path !== "string" || !path) ||
    typeof hide !== "boolean"
  )
    throw new PreviewError("Invalid selection.");
  return { paths: paths as string[], hide };
}

async function addSelected(
  catalog: Catalog,
  library: Library,
  target: PreviewTarget,
  paths: string[],
  hide: boolean,
  signal: AbortSignal,
) {
  const store = catalog.previews;
  if (paths.length + store.ids(library.id, target).length > maxPreviews)
    throw new PreviewError(
      "Not enough preview slots. Remove a preview or select fewer images.",
    );
  const used = store.sources(library.id, target);
  const images = new Map<string, PreviewBytes>();
  for (const path of paths) {
    if (used.has(path))
      throw new PreviewError(
        "This selection includes an existing preview. Reopen the picker to refresh.",
      );
    if (!previewTypes.includes(mediaType(path)))
      throw new PreviewError("Choose PNG, JPEG or WebP images.", 415);
    try {
      const file = await library.assertFile(path);
      checkSize((await stat(file)).size);
      const data = await readFile(file, { signal });
      checkSize(data.length);
      images.set(path, await preparePreview(data, signal));
    } catch {
      throw new PreviewError(
        "Cannot load " +
          path +
          ". Check the file and size limits. No images were added.",
      );
    }
  }
  signal.throwIfAborted();
  store.addFromLibrary(library.id, target, images, hide);
}

export async function servePreview(
  req: IncomingMessage,
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  const store = catalog.previews;
  const image = params.get("image") ?? "";
  if (req.method !== "POST") {
    const bytes = store.read(library.id, image, params.has("thumb"));
    if (!bytes) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, {
        "Content-Type": "image/webp",
        "Content-Length": bytes.length,
      })
      .end(bytes);
    return;
  }
  if (req.headers["x-hoard-library"] !== library.id) {
    res.writeHead(409).end("Library changed. Refresh to continue.");
    return;
  }
  const target: PreviewTarget = params.has("pack")
    ? { pack: params.get("pack")! }
    : { path: params.get("path") ?? "" };
  const action = params.get("action") ?? "";
  try {
    if (action === "visibility") {
      const { paths, hide } = await readSelection(req, pageSize);
      for (const path of paths) {
        if (assetKind(path) !== "Images")
          throw new PreviewError("Only images can be marked preview-only.");
        await library.assertFile(path);
      }
      store.visibility(library.id, paths, hide);
      res.writeHead(204).end();
      return;
    }
    if ("path" in target) await library.assertFile(target.path);
    else if (!catalog.packs.has(library.id, target.pack)) throw new Error();
    if (action === "library") {
      const { paths, hide } = await readSelection(req, maxPreviews);
      await addSelected(catalog, library, target, paths, hide, signal);
    } else if (action === "add" && params.get("source")) {
      await addSelected(
        catalog,
        library,
        target,
        [params.get("source")!],
        false,
        signal,
      );
    } else if (action === "add") {
      if (!previewTypes.includes(req.headers["content-type"] ?? ""))
        throw new PreviewError("Choose a PNG, JPEG or WebP image.", 415);
      checkSize(Number(req.headers["content-length"]));
      const bytes = await preparePreview(await buffer(req), signal);
      if ("pack" in target && !catalog.packs.has(library.id, target.pack))
        throw new Error();
      store.add(library.id, target, bytes);
    } else {
      store.change(library.id, target, image, action);
    }
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(store.ids(library.id, target)));
  } catch (error) {
    if (error instanceof PreviewError) {
      res
        .writeHead(error.status, {
          "Content-Type": "text/plain; charset=utf-8",
        })
        .end(error.message);
      return;
    }
    res
      .writeHead(400)
      .end(
        action === "add"
          ? "Cannot add preview. Check the image, size and preview limit."
          : "Could not save changes. Refresh to continue.",
      );
  }
}
