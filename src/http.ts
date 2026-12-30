import { MetadataError } from "./metadata";
import { servePreview } from "./previewHttp";
import { PackError } from "./packs";
import { Catalog } from "./catalog";
import { thumbnail } from "./thumbnails";
import { createServer, type ServerResponse } from "node:http";
import { open, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { mediaType } from "./formats";
import type { Library } from "./library";

async function sendFile(
  res: ServerResponse,
  file: string,
  download: boolean,
  range?: string,
) {
  if (!(await lstat(file)).isFile()) throw new Error("Not a file");
  const handle = await open(file);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Not a file");
    const size = stat.size;
    const type = mediaType(file);
    if (download || type === "application/octet-stream")
      res.setHeader(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(file.split(/[\\/]/).pop()!),
      );
    res.setHeader("Content-Type", type);
    res.setHeader("Accept-Ranges", "bytes");
    let start = 0,
      end = size - 1;
    const match = range?.match(/^bytes=(\d+)-(\d*)$/);
    if (match) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
      if (start > end) {
        res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
        return;
      }
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
    }
    res.setHeader("Content-Length", end - start + 1);
    if (!size || res.req.method === "HEAD") {
      res.end();
      return;
    }
    await pipeline(
      handle.createReadStream({ start, end, autoClose: false }),
      res,
    );
  } finally {
    await handle.close();
  }
}

export function createApp(
  current: () => Library | undefined,
  authorization: string,
  catalog = new Catalog(),
) {
  return createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
    );
    if (req.headers.authorization !== authorization) {
      res
        .writeHead(401, { "WWW-Authenticate": 'Basic realm="Dragon Hoard"' })
        .end();
      return;
    }
    if (!["GET", "HEAD", "POST"].includes(req.method!)) {
      res.writeHead(405).end();
      return;
    }
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    try {
      const { pathname, searchParams } = new URL(req.url!, "http://localhost");
      const path = searchParams.get("path") ?? "";
      const library = current();
      if (pathname === "/api/previews" && library) {
        await servePreview(
          req,
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
        );
      } else if (req.method === "POST") {
        if (
          !library ||
          !["/api/tags", "/api/packs", "/api/metadata"].includes(pathname) ||
          req.headers["content-type"] !== "application/json"
        ) {
          res.writeHead(405).end();
          return;
        }
        try {
          const limit =
            pathname === "/api/packs"
              ? 4 * 1024 * 1024
              : pathname === "/api/metadata"
                ? 16 * 1024
                : 1024;
          let body = "";
          req.setEncoding("utf8");
          for await (const chunk of req) {
            body += chunk;
            if (body.length > limit) throw new Error();
          }
          const value = JSON.parse(body);
          if (pathname === "/api/packs") {
            if (value?.id !== library.id)
              throw new PackError("Library changed. Refresh and try again.");
            const { entries } = await catalog.scan(library);
            const pack = catalog.packs.change(library.id, entries, value);
            res
              .writeHead(200, { "Content-Type": "application/json" })
              .end(JSON.stringify({ pack }));
            return;
          }
          if (pathname === "/api/metadata") {
            const details = await catalog.metadata.save(library, path, value);
            res
              .writeHead(200, { "Content-Type": "application/json" })
              .end(JSON.stringify(details));
            return;
          }
          await catalog.change(library, path, value);
          res.writeHead(204).end();
        } catch (error) {
          res
            .writeHead(400)
            .end(
              error instanceof PackError || error instanceof MetadataError
                ? error.message
                : "Invalid request.",
            );
        }
      } else if (pathname === "/api/pack-options" && library) {
        const { entries } = await catalog.scan(library);
        const options = catalog.packs.options(
          library.id,
          entries,
          searchParams.get("pack") ?? "",
        );
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(options));
      } else if (pathname === "/api/gallery") {
        const data = library
          ? await catalog.gallery(library, searchParams)
          : null;
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(data));
      } else if (pathname === "/api/thumbnail" && library) {
        const image = await thumbnail(
          await library.assertFile(path),
          controller.signal,
        );
        res.writeHead(200, { "Content-Type": "image/webp" }).end(image);
      } else if (pathname === "/api/file" && library) {
        await sendFile(
          res,
          await library.resolve(path),
          searchParams.has("download"),
          req.headers.range,
        );
      } else {
        const asset = pathname.match(/^\/assets\/[\w-]+\.(css|js)$/);
        if (!asset && pathname !== "/") throw new Error();
        const content = await readFile(
          join(import.meta.dirname, asset ? pathname : "index.html"),
        );
        res
          .writeHead(200, {
            "Content-Type": asset
              ? asset[1] === "css"
                ? "text/css"
                : "text/javascript"
              : "text/html",
          })
          .end(content);
      }
    } catch {
      if (!res.headersSent) res.writeHead(404).end();
      else res.destroy();
    }
  });
}
