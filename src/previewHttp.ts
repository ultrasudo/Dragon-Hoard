import type { IncomingMessage, ServerResponse } from "node:http";
import type { Library } from "./library";
import type { Catalog } from "./catalog";
import { maxUploadBytes, type PreviewTarget } from "./artwork";
import { preparePreview } from "./thumbnails";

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
    if ("path" in target) await library.assertFile(target.path);
    else if (!catalog.packs.has(library.id, target.pack)) throw new Error();
    if (action === "add") {
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(
          req.headers["content-type"] ?? "",
        )
      ) {
        res.writeHead(415).end("Choose a PNG, JPEG or WebP image.");
        return;
      }
      const length = Number(req.headers["content-length"]);
      if (
        !Number.isSafeInteger(length) ||
        length <= 0 ||
        length > maxUploadBytes
      ) {
        res.writeHead(413).end("Choose an image up to 12 MB.");
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = await preparePreview(Buffer.concat(chunks), signal);
      if ("pack" in target && !catalog.packs.has(library.id, target.pack))
        throw new Error();
      store.add(library.id, target, bytes);
    } else {
      store.change(library.id, target, image, action);
    }
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(store.ids(library.id, target)));
  } catch {
    res
      .writeHead(400)
      .end(
        action === "add"
          ? "Cannot add preview. Check the image, size and preview limit."
          : "Preview unavailable. Refresh to continue.",
      );
  }
}
