import { createReadStream } from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, extname } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import type { Catalog } from "./catalog";
import type { Library } from "./library";

// Export exactly one registered variant and material set. Restore the artist's
// folder layout next to the model, leaving any source archives intact.
export async function downloadModel(
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  if (params.get("library") !== library.id) throw new Error("Library changed");
  const { entries } = await catalog.scan(library);
  const entry = entries.find((e) => e.path === params.get("asset"));
  const variant = params.get("variant");
  const quality = params.get("quality");
  if (
    !entry?.files?.model ||
    !variant ||
    (entry.path !== variant && !entry.files.formats.includes(variant))
  )
    throw new Error("Unknown model");
  const materials = entry.files.model.materials.filter(
    (m) => m.quality === quality,
  );
  if (!materials.length) throw new Error("Unknown material set");
  const name = basename(variant);
  const folder =
    entry.path.slice(0, entry.path.lastIndexOf("/") + 1) +
    "Materials/" +
    quality +
    "/";
  const files = [
    { path: variant, name },
    ...materials.map(({ path }) => ({ path, name: path.slice(folder.length) })),
  ];
  const sources = [];
  for (const file of files) {
    signal.throwIfAborted();
    sources.push({
      name: file.name,
      source: await library.mediaFile(file.path),
    });
  }
  const zip = new ZipFile();
  const output = zip.outputStream as Readable;
  zip.on("error", (error) => output.destroy(error));
  for (const { name, source } of sources) {
    zip.addReadStreamLazy(name, { compress: false }, (ready) => {
      const input = createReadStream(source, { signal });
      input.on("error", (error) => output.destroy(error));
      ready(null, input);
    });
  }
  const download = basename(name, extname(name)) + "-" + quality + ".zip";
  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    "attachment; filename*=UTF-8''" + encodeURIComponent(download),
  );
  zip.end();
  await pipeline(output, res, { signal });
}
