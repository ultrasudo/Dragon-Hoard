import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { Catalog } from "../catalog";
import { occupied, validLibraryName, type Library } from "../library";
import { readPackage, UnityError, type UnityItem } from "./package";
import { packageCover } from "./cover";
import { signature } from "./store";

function select(items: UnityItem[], guids: unknown) {
  if (guids === undefined) return items;
  if (!Array.isArray(guids) || !guids.length)
    throw new UnityError("Select at least one file.");
  const chosen = new Set(guids);
  const files = items.filter((item) => !item.folder && chosen.has(item.guid));
  if (files.length !== guids.length)
    throw new UnityError("Invalid selection. Reopen this package.");
  // Include only parent folder metadata for partial extractions.
  const folders = new Set<string>();
  for (const file of files) {
    let path = file.path;
    while (path.includes("/")) {
      path = path.slice(0, path.lastIndexOf("/"));
      if (folders.has(path)) break;
      folders.add(path);
    }
  }
  return files.concat(
    items.filter((item) => item.folder && folders.has(item.path)),
  );
}

export async function extractPack(
  library: Library,
  catalog: Catalog,
  path: string,
  options: { name?: unknown; version?: unknown; guids?: unknown },
  signal: AbortSignal,
) {
  const name =
    typeof options?.name === "string" ? options.name.trim().normalize() : "";
  if (!validLibraryName(name) || name.length > 100)
    throw new UnityError("Choose a valid folder name up to 100 characters.");
  if (typeof options.version !== "string")
    throw new UnityError("Reopen this package before extracting.", 409);
  const target = join(library.directory, name);
  async function checkTarget() {
    if (await occupied(target))
      throw new UnityError(
        "That folder or file already exists. Choose another name.",
        409,
      );
    catalog.packs.checkAvailable(library.id, name, name);
  }
  await checkTarget();
  const { file, stamp, items } = await catalog.unity.forExtraction(
    library,
    path,
    options.version,
  );
  const selected = select(items, options.guids);
  const byId = new Map(selected.map((item) => [item.guid, item]));
  for (const item of selected) {
    if (!item.path.split("/").every(validLibraryName))
      throw new UnityError("Invalid Unity path.");
  }
  // Write to a private, hidden directory on the target filesystem. An abort,
  // a failed gzip checksum or a full drive must never publish partial results.
  const stage = await mkdtemp(join(library.directory, ".hoard-unity-"));
  let published = false;
  try {
    const directories = new Set([stage]);
    async function ensureDirectory(dir: string) {
      if (directories.has(dir)) return;
      await mkdir(dir, { recursive: true });
      directories.add(dir);
    }
    const result = await readPackage(
      file,
      signal,
      async (guid, part, entry) => {
        const item = byId.get(guid);
        if (!item) return;
        const dest =
          join(stage, item.path) + (part === "asset.meta" ? ".meta" : "");
        await ensureDirectory(dirname(dest));
        await pipeline(entry.body, createWriteStream(dest, { flags: "wx" }), {
          signal,
        });
      },
    );
    // The stream can supply asset bytes before their pathname. Verify the
    // complete second pass against the exact manifest shown to the user.
    if (
      (await signature(file)) !== stamp ||
      result.items.length !== items.length ||
      result.items.some(({ guid, path, size, meta, folder }, index) => {
        const prior = items[index];
        return (
          prior.guid !== guid ||
          prior.path !== path ||
          prior.size !== size ||
          prior.meta !== meta ||
          prior.folder !== folder
        );
      })
    )
      throw new UnityError("Package changed while extracting. Reopen it.", 409);
    for (const item of selected) {
      signal.throwIfAborted();
      if (item.folder) await ensureDirectory(join(stage, item.path));
    }
    await checkTarget();
    signal.throwIfAborted();
    await rename(stage, target);
    published = true;
  } finally {
    if (!published) await rm(stage, { recursive: true, force: true });
  }

  catalog.invalidate(library);
  const files = selected
    .filter((item) => !item.folder)
    .map((item) => ({
      path: name + "/" + item.path,
      name: basename(item.path),
    }));
  let pack;
  try {
    pack = catalog.packs.change(library.id, files, {
      action: "save",
      name,
      folder: name,
      paths: [],
    });
    if (!pack) throw new Error();
  } catch {
    throw new UnityError(
      "Files extracted to " +
        name +
        ". Refresh and link this folder to a pack.",
      500,
    );
  }

  // Artwork is optional. A catalog error here must not make the user
  // retry an extraction after the new folder and pack are already saved.
  try {
    const previews = new Map<string, Uint8Array>();
    for (const item of selected) {
      if (!item.preview || item.folder) continue;
      const png = catalog.unity.image(
        library.id,
        path,
        options.version,
        item.guid,
      );
      if (png) previews.set(name + "/" + item.path, png);
    }
    const cover = catalog.unity.image(
      library.id,
      path,
      options.version,
      packageCover,
    );
    catalog.previews.addEmbedded(library.id, pack, previews, cover);
  } catch (error) {
    console.warn("Could not save embedded Unity previews", error);
  }
  return { pack, count: files.length };
}
