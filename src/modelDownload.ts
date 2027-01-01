import { createReadStream } from "node:fs";
import type { ServerResponse } from "node:http";
import { basename, extname } from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ZipFile } from "yazl";
import type { Catalog } from "./catalog";
import { variantMaterials } from "./modelFiles";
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
  const variant = params.get("variant") ?? "";
  const quality = params.get("quality");
  const materials = variantMaterials(entry, variant, quality);
  const name = basename(variant);
  const material = entry?.files?.model?.primaryMap;
  const files = material ? materials : [{ path: variant, name }, ...materials];
  const download =
    (material?.name ?? basename(name, extname(name))) + "-" + quality + ".zip";
  await downloadZip(res, library, signal, download, files);
}

export async function downloadUnreal(
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  if (params.get("library") !== library.id) throw new Error("Library changed");
  const { entries } = await catalog.scan(library);
  const entry = entries.find((e) => e.path === params.get("asset"));
  if (!entry?.unrealFiles?.length) throw new Error("Unknown Unreal bundle");
  const folder = entry.path.slice(0, -entry.name.length);
  const files = [entry.path, ...entry.unrealFiles].map((path) => ({
    path,
    name: path.slice(folder.length),
  }));
  await downloadZip(
    res,
    library,
    signal,
    basename(entry.name, extname(entry.name)) + ".zip",
    files,
  );
}

export async function downloadResources(
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  if (params.get("library") !== library.id) throw new Error("Library changed");
  const { entries } = await catalog.scan(library);
  const entry = entries.find((e) => e.path === params.get("asset"));
  const resources = entry?.files?.learning?.resources;
  if (!entry || !resources?.length) throw new Error("Unknown resource bundle");
  const prefix = entry.path.slice(0, -entry.name.length) + "Resources/";
  const files = resources.map((path) => ({
    path,
    name: path.slice(prefix.length),
  }));
  await downloadZip(
    res,
    library,
    signal,
    basename(entry.name, extname(entry.name)) + "-resources.zip",
    files,
  );
}

async function downloadZip(
  res: ServerResponse,
  library: Library,
  signal: AbortSignal,
  download: string,
  files: { path: string; name: string }[],
) {
  const sources = [];
  for (const file of files) {
    signal.throwIfAborted();
    sources.push({
      name: file.name,
      path: file.path,
      source: await library.mediaSource(file.path),
    });
  }
  const zip = new ZipFile();
  const output = zip.outputStream as Readable;
  zip.on("error", (error) => output.destroy(error));
  for (const { name, path, source } of sources) {
    zip.addReadStreamLazy(name, { compress: false }, (ready) => {
      const stream =
        typeof source === "string"
          ? Promise.resolve(createReadStream(source, { signal }))
          : source.open(path, signal);
      void stream
        .then((input) => {
          input.on("error", (error: Error) => output.destroy(error));
          ready(null, input);
        })
        .catch((error) => output.destroy(error));
    });
  }
  res.setHeader("Content-Type", "application/zip");
  res.setHeader(
    "Content-Disposition",
    "attachment; filename*=UTF-8''" + encodeURIComponent(download),
  );
  zip.end();
  await pipeline(output, res, { signal });
}
