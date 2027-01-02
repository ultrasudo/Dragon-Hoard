import { unrealProject } from "./unreal";
import { inspectUnreal, projectPackages } from "./unrealHttp";
import { serveFileEdits } from "./editFilesHttp";
import { serveMaterialCheck } from "./materialCheck";
import { canBeHdri, canBeToneMapped } from "./hdri";
import { serveBlend } from "./blender";
import { serveArchive } from "./archives/http";
import { serveUnity } from "./unity/http";
import {
  downloadModel,
  downloadResources,
  downloadUnreal,
} from "./modelDownload";
import { importAsset } from "./importHttp";
import { sendLocalFile, sendMedia } from "./media";
import { MetadataError } from "./sidecar";
import { servePreview } from "./previewHttp";
import { PackError } from "./packs";
import { Catalog } from "./catalog";
import { thumbnail } from "./thumbnails";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Library } from "./library";

const bundles = new Map([
  ["/api/model", downloadModel],
  ["/api/unreal", downloadUnreal],
  ["/api/resources", downloadResources],
]);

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
      "default-src 'self'; img-src 'self' blob: data:; connect-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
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
      if (
        library?.synology &&
        (pathname === "/api/asset-files" ||
          (req.method === "POST" &&
            [
              "/api/inbox",
              "/api/unity",
              "/api/archive",
              "/api/metadata",
              "/api/tags",
            ].includes(pathname)))
      ) {
        res
          .writeHead(403)
          .end(
            "Open this library as a mounted network drive to make this change.",
          );
        return;
      }
      if (
        pathname === "/api/inbox-preview" &&
        library?.drive &&
        !library.synology &&
        req.method === "GET"
      ) {
        if (req.headers["x-hoard-library"] !== library.id) {
          res.writeHead(409).end();
          return;
        }
        const file = await library.drive.inbox.previewSource(
          searchParams.get("token") ?? "",
        );
        const tone =
          searchParams.get("tonemapped") === "1" && canBeToneMapped(file);
        if (canBeHdri(file) || tone) {
          const image = await thumbnail(
            file,
            controller.signal,
            tone ? "tonemapped" : undefined,
          );
          res.writeHead(200, { "Content-Type": "image/webp" }).end(image);
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        await sendLocalFile(res, file);
        return;
      }
      if (
        pathname === "/api/drive/status" &&
        library?.drive &&
        req.method === "GET"
      ) {
        await library.drive.check();
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(library.drive.status()));
        return;
      }
      if (
        req.method === "POST" &&
        library?.drive &&
        (!library.drive.online || !(await library.drive.check()))
      ) {
        res.writeHead(503).end("Reconnect the network drive to make changes.");
        return;
      }
      if (
        pathname === "/api/inbox" &&
        library?.drive &&
        req.method === "POST"
      ) {
        if (req.headers["x-hoard-library"] !== library.id) {
          res.writeHead(409).end("Library changed. Reopen the import dialog.");
          return;
        }
        try {
          const result = await library.drive.inbox.list();
          res
            .writeHead(200, { "Content-Type": "application/json" })
            .end(JSON.stringify(result));
        } catch {
          res
            .writeHead(403)
            .end(
              "Cannot open the downloads folder on this network drive. Check write access.",
            );
        }
      } else if (
        pathname === "/api/unreal-type" &&
        library &&
        req.method === "GET"
      ) {
        if (searchParams.get("library") !== library.id) {
          res.writeHead(409).end();
          return;
        }
        const data = unrealProject(path)
          ? await projectPackages(library, catalog, path, searchParams)
          : await inspectUnreal(library, path, controller.signal);
        res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(data));
      } else if (
        pathname === "/api/blend" &&
        library &&
        (req.method === "GET" || req.method === "POST")
      ) {
        const refresh = req.method === "POST";
        if (refresh && req.headers["x-hoard-library"] !== library.id) {
          res.writeHead(409).end("Library changed. Refresh to continue.");
          return;
        }
        await serveBlend(
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
          refresh,
        );
      } else if (
        pathname === "/api/material-check" &&
        library &&
        req.method === "GET"
      ) {
        await serveMaterialCheck(
          req,
          res,
          searchParams.get("folder") ?? "",
          library,
          catalog,
          controller.signal,
        );
      } else if (pathname === "/api/asset-files" && library) {
        await serveFileEdits(
          req,
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
        );
      } else if (pathname === "/api/archive" && library) {
        await serveArchive(
          req,
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
        );
      } else if (pathname === "/api/unity" && library) {
        await serveUnity(
          req,
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
        );
      } else if (pathname === "/api/previews" && library) {
        await servePreview(
          req,
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
        );
      } else if (
        pathname === "/api/import" &&
        library &&
        req.method === "POST"
      ) {
        await importAsset(
          req,
          res,
          library,
          catalog,
          searchParams.get("name") ?? "",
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
            // An HDRI's first custom terms or clearing them changes which
            // document belongs to the card, including for offline transfers.
            if (canBeHdri(path)) catalog.invalidate(library);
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
        const mode =
          searchParams.get("tonemapped") === "1" && canBeToneMapped(path)
            ? "tonemapped"
            : searchParams.get("displacement") === "1"
              ? "displacement"
              : searchParams.get("hdri") === "1" && canBeHdri(path)
                ? "hdri"
                : undefined;
        const image = library.drive
          ? await library.drive.thumbnail(
              library,
              path,
              controller.signal,
              mode,
            )
          : await thumbnail(
              await library.assertFile(path),
              controller.signal,
              mode,
            );
        res.writeHead(200, { "Content-Type": "image/webp" }).end(image);
      } else if (library && req.method === "GET" && bundles.has(pathname)) {
        await bundles.get(pathname)!(
          res,
          searchParams,
          library,
          catalog,
          controller.signal,
        );
      } else if (pathname === "/api/file" && library) {
        await sendMedia(
          res,
          library,
          path,
          searchParams.has("download"),
          controller.signal,
        );
      } else {
        const asset = pathname.match(/^\/assets\/[\w.-]+\.(css|js|mjs)$/);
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
      if (!res.headersSent) {
        res.removeHeader("Content-Length");
        res.removeHeader("Content-Range");
        res.removeHeader("Content-Disposition");
        res.writeHead(404).end();
      } else res.destroy();
    }
  });
}
