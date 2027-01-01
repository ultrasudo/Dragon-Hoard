import type { IncomingMessage, ServerResponse } from "node:http";
import { assetPaths } from "./assetFiles";
import type { Catalog } from "./catalog";
import { inventory } from "./editFilesHttp";
import type { StoredMaterial } from "./fileEdits";
import { digest, ImportError } from "./fileStorage";
import { substanceFormat } from "./formats";
import { validLibraryName, type Library } from "./library";
import { materialRoot } from "./materialLayout";

async function lookup(
  library: Library,
  catalog: Catalog,
  folder: string,
  signal: AbortSignal,
  comparePreviews: boolean,
): Promise<StoredMaterial | null> {
  if (!validLibraryName(folder))
    throw new ImportError("Choose a valid material folder name.");
  const { entries } = await catalog.scan(library);
  const key = folder.normalize().toLowerCase();
  const inside = entries.filter(
    ({ path }) => path.split("/", 1)[0].normalize().toLowerCase() === key,
  );
  if (!inside.length) return null;
  const cards = inside.filter(({ path, files }) => {
    const model = files?.model;
    return (
      model &&
      (model.primaryMap || model.materialSet || substanceFormat(path)) &&
      materialRoot(path, model.materialSet).normalize().toLowerCase() ===
        key + "/"
    );
  });
  if (cards.length !== 1)
    throw new ImportError(
      "That name is already in use. Choose a different material name.",
      409,
    );
  const { path } = cards[0];
  const current = library.synology
    ? undefined
    : await inventory(library, catalog, path, entries);
  const files =
    current?.files ?? catalog.metadata.portable(library.id, path).files;
  if (!files?.model)
    throw new ImportError("Rescan the library and try again.", 409);
  const hashes: Record<string, string> = {};
  const { formats, model, previews } = assetPaths(path, files);
  // Compare originals, even when a local offline copy is available.
  for (const item of [
    path,
    ...formats,
    ...(comparePreviews ? previews : []),
    ...model!.materials.map((m) => m.path),
  ]) {
    signal.throwIfAborted();
    const source = library.synology
      ? await library.synology.open(item, signal)
      : await library.assertFile(item);
    hashes[item] = await digest(source, signal);
  }
  return { path, files, version: current?.version, hashes };
}

export async function serveMaterialCheck(
  req: IncomingMessage,
  res: ServerResponse,
  folder: string,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  if (req.headers["x-hoard-library"] !== library.id) {
    res.writeHead(409).end("Library changed. Refresh before importing.");
    return;
  }
  try {
    const match = await lookup(
      library,
      catalog,
      folder,
      signal,
      req.headers["x-hoard-compare-previews"] === "1",
    );
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify(match));
  } catch (error) {
    if (signal.aborted) return;
    if (error instanceof ImportError)
      res.writeHead(error.status).end(error.message);
    else if ((error as NodeJS.ErrnoException).code === "ENOENT")
      res
        .writeHead(409)
        .end(
          "This material has missing files. Check the library before retrying.",
        );
    else
      res
        .writeHead(500)
        .end(
          "Could not read the original material. Check the files and connection.",
        );
  }
}
