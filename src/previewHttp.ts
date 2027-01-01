import {
  pageSize,
  maxPreviews,
  maxUploadBytes,
  imageLimit,
  maxVideoBytes,
  videoLimit,
} from "./limits";
import { buffer } from "node:stream/consumers";
import { stat, readFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { sendMedia } from "./media";
import { mediaRange } from "./byteRange";
import { checkHeader, checkVideoFile } from "./video";
import type { SelectedPreview } from "./previews";
import { assetKind, canHide, mediaType } from "./formats";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Library } from "./library";
import type { Catalog } from "./catalog";
import {
  previewTypes,
  videoTypes,
  isVideoPreview,
  type PreviewTarget,
} from "./artwork";
import { preparePreview, thumbnail } from "./thumbnails";
import { shareView } from "./sharedPreviews";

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
      "Not enough preview slots. Remove a preview or select fewer files.",
    );
  const used = store.sources(library.id, target);
  const selection = new Map<string, SelectedPreview>();
  for (const path of paths) {
    if (used.has(path))
      throw new PreviewError(
        "This selection includes an existing preview. Reopen the picker to refresh.",
      );
    const type = mediaType(path);
    if (!previewTypes.includes(type))
      throw new PreviewError("Choose PNG, JPEG, WebP, MP4 or WebM files.", 415);
    try {
      const file = library.synology ?? (await library.assertFile(path));
      if (typeof file !== "string") {
        const { size } = await file.stat(path, signal);
        const video = videoTypes.includes(type);
        if (!video) checkSize(size);
        const data = await buffer(
          await file.open(path, signal, {
            start: 0,
            end: video ? Math.min(4096, size) - 1 : size - 1,
          }),
        );
        if (video) {
          checkHeader(data, type);
          selection.set(path, { video: type });
        } else selection.set(path, await preparePreview(data, signal));
        continue;
      }
      if (videoTypes.includes(type)) {
        await checkVideoFile(file, type);
        selection.set(path, { video: type });
        continue;
      }
      checkSize((await stat(file)).size);
      const data = await readFile(file, { signal });
      checkSize(data.length);
      selection.set(path, await preparePreview(data, signal));
    } catch {
      throw new PreviewError(
        "Cannot load " +
          path +
          ". Check the file and size limits. No previews were added.",
      );
    }
  }
  signal.throwIfAborted();
  store.addFromLibrary(library.id, target, selection, hide);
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
    if (image.startsWith("file-")) {
      const path = store.imageSource(library.id, image);
      if (!path) {
        res.writeHead(404).end();
        return;
      }
      if (!params.has("thumb"))
        return sendMedia(res, library, path, false, signal);
      const bytes = library.drive
        ? await library.drive.thumbnail(library, path, signal)
        : await thumbnail(await library.assertFile(path), signal);
      res
        .writeHead(200, {
          "Content-Type": "image/webp",
          "Content-Length": bytes.length,
        })
        .end(bytes);
      return;
    }
    if (isVideoPreview(image)) {
      if (params.has("thumb")) {
        res.writeHead(404).end();
        return;
      }
      const video = store.video(library.id, image);
      if (video.path !== undefined)
        return sendMedia(res, library, video.path, false, signal);
      res.setHeader("Content-Type", mediaType(image));
      const range = mediaRange(res, video.size);
      if (range) await pipeline(video.parts(range.start, range.end), res);
      return;
    }
    const bytes = store.read(library.id, image, params.has("thumb"));
    if (!bytes) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, {
        "Content-Type": image.endsWith(".png") ? "image/png" : "image/webp",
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
        if (!canHide(assetKind(path)))
          throw new PreviewError(
            "Only images and videos can be marked preview-only.",
          );
        await library.checkOriginal(path, signal);
      }
      store.visibility(library.id, paths, hide);
      res.writeHead(204).end();
      return;
    }
    if ("path" in target) await library.checkOriginal(target.path, signal);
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
      const type = req.headers["content-type"] ?? "";
      const size = Number(req.headers["content-length"]);
      if (!previewTypes.includes(type))
        throw new PreviewError(
          "Choose a PNG, JPEG, WebP, MP4 or WebM file.",
          415,
        );
      if (videoTypes.includes(type)) {
        if (!Number.isSafeInteger(size) || size <= 0 || size > maxVideoBytes)
          throw new PreviewError(
            `Choose a video up to ${videoLimit} or select it from the library.`,
            413,
          );
        await store.addVideo(library.id, target, type, req, size, signal);
      } else {
        checkSize(size);
        const bytes = await preparePreview(await buffer(req), signal);
        if ("path" in target) {
          if (store.ids(library.id, target).length >= maxPreviews)
            throw new PreviewError("Remove a preview to save another view.");
          const path = await shareView(
            library,
            target.path,
            bytes.image,
            signal,
          ).catch(() => {
            throw new PreviewError(
              "Cannot save the preview beside this asset. Check library write access.",
              403,
            );
          });
          store.addFromLibrary(
            library.id,
            target,
            new Map([[path, bytes]]),
            false,
          );
        } else store.add(library.id, target, bytes);
      }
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
          ? "Cannot add preview. Check the format, size and preview limit."
          : "Could not save changes. Refresh to continue.",
      );
  }
}
