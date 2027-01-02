import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
  rmdir,
  unlink,
} from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, join } from "node:path";
import { metadataSuffix } from "./assetDetails";
import { renderPattern, viewPattern } from "./artwork";
import {
  assetPaths,
  checkFiles,
  manifestHeader,
  manifestLimit,
  type AssetFiles,
} from "./assetFiles";
import type { Catalog } from "./catalog";
import { editablePaths, type FileInventory } from "./fileEdits";
import {
  publishFile,
  matchingLicense,
  stageLicense,
  ImportError,
  type LicenseMatch,
} from "./fileStorage";
import { checkPreview, checkPreviewSize, reader } from "./importBundle";
import {
  occupied,
  validLibraryName,
  type Library,
  type Entry,
} from "./library";
import { ownedPaths } from "./offlineGroup";
import { sharedPreviewFiles } from "./sharedPreviews";
import {
  MetadataError,
  readCredits,
  SidecarConflict,
  SidecarRecoveryError,
} from "./sidecar";
import { storedTextureSize } from "./storedTextureSize";
import { hdriCandidate } from "./hdri";

const stale = () =>
  new ImportError(
    "Files or metadata changed. Rescan and reopen this asset.",
    409,
  );
const invalid = () =>
  new ImportError(
    "Check file names, formats and quality levels. Remove duplicate files.",
  );

async function inspect(library: Library, path: string) {
  try {
    const file = await library.assertFile(path);
    const { size, dev, ino, mtimeMs, ctimeMs } = await lstat(file);
    return { size, dev, ino, mtimeMs, ctimeMs };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new ImportError(
      "An asset path is unavailable or contains a link.",
      409,
    );
  }
}

export async function inventory(
  library: Library,
  catalog: Catalog,
  path: string,
  entries: Entry[],
  licenseOnly = false,
): Promise<FileInventory & { revision: number }> {
  const entry = entries.find((e) => e.path === path);
  if (!entry) throw new ImportError("Select an existing asset.", 404);
  if (entry.hdri && !licenseOnly)
    throw new ImportError("Edit this HDRI on its parent asset.", 409);
  const metadata = catalog.metadata.portable(library.id, path);
  const files = metadata.files ?? { formats: [], previews: [] };
  const editable = editablePaths(path, files);
  // Linked resolutions are managed on the model. A license-only edit
  // operates on the HDRI's own metadata and document.
  const owned = new Set(
    entry.hdri ? editable : [...ownedPaths(entry), ...editable],
  );
  if (entry.unityMetadata?.includes(path + ".meta")) owned.add(path + ".meta");
  if (entry.cover) owned.add(entry.cover);
  if (!licenseOnly) {
    const owners = new Set([path, ...(entry.files?.formats ?? [])]);
    for (const material of entry.files?.model?.materials ?? [])
      if (material.hdri) owners.add(material.path);
    const previews = await sharedPreviewFiles(library, owners).catch(() => {
      throw stale();
    });
    for (const preview of previews) owned.add(preview);
  }
  let sharedLicense: string | undefined;
  for (const other of entries) {
    if (other === entry || other.hdri?.inheritedLicense) continue;
    for (const item of ownedPaths(other)) {
      if (other.hdri && item !== other.files?.licenseFile) continue;
      if (entry.hdri?.owner === other.path && item === path) continue;
      if (!owned.has(item)) continue;
      if (
        item === entry.files?.licenseFile &&
        item === other.files?.licenseFile
      )
        sharedLicense = item;
      else if (item === entry.cover) owned.delete(item);
      else
        throw new ImportError(
          "Another asset shares one of these files. Separate the files before editing.",
          409,
        );
    }
    if (other.cover && other.cover === entry.cover) owned.delete(other.cover);
  }
  const revision = catalog.metadata.get(library.id, path).revision;
  const hash = createHash("sha256").update(
    JSON.stringify([path, metadata, revision, sharedLicense]),
  );
  const sizes = new Map<string, number>();
  for (const item of owned) {
    const info = await inspect(library, item);
    hash.update(JSON.stringify([item, info]));
    if (info) sizes.set(item, info.size);
  }
  if (!sizes.has(path)) throw stale();
  const affected = [...sizes.keys()].filter((item) => item !== sharedLicense);
  if (await occupied(join(library.directory, path + metadataSuffix)))
    affected.push(path + metadataSuffix);
  const items = editable.map((path) => ({
    path,
    name: basename(path),
    size: sizes.get(path) ?? 0,
    missing: !sizes.has(path),
  }));
  return { version: hash.digest("hex"), revision, files, items, affected };
}

type Source = string | number;
interface Plan {
  files: AssetFiles;
  newPreviews: Set<string>;
  changes: Map<string, Source>;
  retire: string[];
  removedScenes: Set<string>;
  credits?: ReturnType<typeof readCredits>;
  licenseFrom?: string;
  reuse?: { match: LicenseMatch; staged: string };
}
function plan(
  current: FileInventory,
  proposed: AssetFiles,
  sources: Source[],
  bytes: number,
  addPreviews: string[] = [],
): Plan {
  const [primary] = current.items;
  if (!Array.isArray(addPreviews)) throw invalid();
  const files = {
    ...proposed,
    hdri:
      current.files.hdri ??
      (proposed?.toneMapped?.length && hdriCandidate(primary.name)
        ? (true as const)
        : undefined),
    previews: [...current.files.previews, ...addPreviews],
  };
  try {
    checkFiles(files, validLibraryName, primary.name);
    if (files.model?.materialSet !== current.files.model?.materialSet)
      throw invalid();
  } catch {
    throw invalid();
  }
  const proposedPaths = assetPaths(primary.path, files);
  const newPreviews = new Set(
    proposedPaths.previews.slice(current.files.previews.length),
  );
  const paths = [...editablePaths(primary.path, files), ...newPreviews];
  if (!Array.isArray(sources) || sources.length !== paths.length)
    throw invalid();
  if (
    files.formats.some(
      (f) =>
        f.normalize().toLowerCase() === primary.name.normalize().toLowerCase(),
    )
  )
    throw invalid();
  const changes = new Map<string, Source>();
  const used = new Set<string>();
  const unchanged = new Set<string>();
  const originals = new Map(current.items.map((item) => [item.path, item]));
  for (const [index, target] of paths.entries()) {
    const source = sources[index];
    if (newPreviews.has(target)) {
      if (typeof source !== "number") throw invalid();
      checkPreviewSize(target, source);
    }
    if (typeof source === "string") {
      const old = originals.get(source);
      if (
        !old ||
        used.has(source) ||
        (index === 0) !== (source === primary.path) ||
        old.name !== basename(target)
      )
        throw invalid();
      used.add(source);
      if (source === target) {
        unchanged.add(target);
        continue;
      }
      if (old.missing) throw invalid();
    } else {
      if (!Number.isSafeInteger(source) || source < 0) throw invalid();
      bytes -= source;
    }
    changes.set(target, source);
  }
  if (bytes !== 0) throw invalid();
  const owned = new Set(current.affected);
  const retire = current.items
    .filter((item) => owned.has(item.path) && !unchanged.has(item.path))
    .map((item) => item.path);
  // A replacement at the same path keeps its cached render. Only remove
  // previews when the scene itself is dropped from the asset.
  const formats = new Set(proposedPaths.formats);
  const removedScenes = new Set(
    assetPaths(primary.path, current.files).formats.filter(
      (path) => /\.blend$/i.test(path) && !formats.has(path),
    ),
  );
  if (removedScenes.size) {
    for (const item of owned) {
      if (originals.has(item)) continue;
      const owner =
        renderPattern.exec(item)?.[1] ?? viewPattern.exec(item)?.[1];
      if (owner && removedScenes.has(owner)) retire.push(item);
    }
  }
  return { files, changes, retire, newPreviews, removedScenes };
}

// Only the license is replaceable from Metadata. Keep every other attachment
// from the server inventory, including model materials and alternate formats.
function licensePlan(
  current: FileInventory,
  value: Record<string, unknown>,
  bytes: number,
): Plan {
  const { name, licenseFrom } = value;
  if (typeof name !== "string" || !validLibraryName(name))
    throw new ImportError("Choose a valid license filename.");
  if (
    licenseFrom !== undefined &&
    (typeof licenseFrom !== "string" || !licenseFrom || bytes)
  )
    throw new ImportError("Choose one license file.");
  const files = { ...current.files, licenseFile: name };
  const primary = current.items[0].path;
  const target = assetPaths(primary, files).licenseFile;
  const sources = editablePaths(primary, files).map((path) =>
    path === target ? bytes : path,
  );
  return {
    ...plan(current, files, sources, bytes),
    credits: readCredits(value),
    licenseFrom,
  };
}

async function receive(
  req: IncomingMessage,
  current: FileInventory & { revision: number },
  stage: string,
  action: "save" | "delete" | "license",
  signal: AbortSignal,
) {
  const prefix = Number(req.headers[manifestHeader]);
  const total = Number(req.headers["content-length"]);
  if (
    !Number.isSafeInteger(prefix) ||
    prefix <= 0 ||
    prefix > manifestLimit(current.items[0].name) ||
    !Number.isSafeInteger(total) ||
    total < prefix
  )
    throw invalid();
  const input = reader(req);
  const chunks = [];
  for await (const part of input.take(prefix)) chunks.push(part);
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw invalid();
  }
  let edit: Plan | undefined;
  const bytes = total - prefix;
  if (action === "license") {
    if (value?.revision !== current.revision) throw stale();
    edit = licensePlan(current, value, bytes);
  } else {
    if (value?.version !== current.version) throw stale();
    if (action === "save")
      edit = plan(
        current,
        value.files,
        value.sources,
        bytes,
        value.addPreviews,
      );
    else if (bytes) throw invalid();
  }
  if (edit && !edit.licenseFrom)
    for (const [path, source] of edit.changes) {
      if (typeof source !== "number") continue;
      signal.throwIfAborted();
      const dest = join(stage, path);
      await mkdir(dirname(dest), { recursive: true });
      const file = await open(dest, "wx");
      try {
        await file.writeFile(input.take(source));
        await file.sync();
      } finally {
        await file.close();
      }
      if (edit.newPreviews.has(path)) await checkPreview(path, dest, signal);
    }
  await input.finish();
  return edit;
}

// A replacement keeps its old filename. Read the new header, or the existing
// file's header when a previously unlisted environment gets its first card.
async function refreshHdriSizes(
  library: Library,
  current: FileInventory,
  edit: Plan,
  stage: string,
) {
  const materials = edit.files.model?.materials;
  if (!materials?.some((m) => m.hdri)) return;
  const paths = assetPaths(current.items[0].path, edit.files).model!.materials;
  const stored = new Map(current.items.map((item) => [item.path, item]));
  for (const [i, material] of materials.entries()) {
    if (!material.hdri) continue;
    const path = paths[i].path;
    const source = edit.changes.get(path) ?? path;
    if (typeof source === "number") {
      material.hdri =
        (await storedTextureSize(join(stage, path), source)) ?? true;
    } else if (material.hdri === true) {
      const file = stored.get(source);
      if (file && !file.missing)
        material.hdri =
          (await storedTextureSize(
            await library.assertFile(source),
            file.size,
          )) ?? true;
    }
  }
}

// Never traverse an existing link, including one in a material subfolder.
async function destination(library: Library, path: string) {
  let parent = library.directory;
  const parts = path.split("/");
  const name = parts.pop()!;
  for (const part of parts) {
    parent = join(parent, part);
    try {
      await mkdir(parent);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    if (!(await lstat(parent)).isDirectory()) throw stale();
  }
  return join(parent, name);
}

async function apply(
  library: Library,
  catalog: Catalog,
  path: string,
  current: FileInventory,
  edit: Plan | undefined,
  stage: string,
  signal: AbortSignal,
) {
  const retired = edit?.retire ?? current.affected;
  const retiredSet = new Set(retired);
  const meta = path + metadataSuffix;
  const trash = retired.length
    ? await mkdtemp(join(library.directory, ".hoard-trash-"))
    : undefined;
  const undo: (() => Promise<void>)[] = [];
  let keepTrash = false;
  try {
    const { entries } = await catalog.scan(library);
    await catalog.metadata.editFiles(library, path, async (save) => {
      if (
        (await inventory(library, catalog, path, entries, !!edit?.credits))
          .version !== current.version
      )
        throw stale();
      try {
        if (edit?.reuse)
          await stageLicense(
            library,
            edit.reuse.match,
            edit.reuse.staged,
            signal,
          );
        if (trash && edit && current.affected.includes(meta)) {
          await mkdir(dirname(join(trash, meta)), { recursive: true });
          await copyFile(
            join(library.directory, meta),
            join(trash, meta),
            constants.COPYFILE_EXCL,
          );
        }
        for (const item of retired) {
          signal.throwIfAborted();
          const file =
            item === meta
              ? join(library.directory, meta)
              : await library.assertFile(item);
          const backup = join(trash!, item);
          await mkdir(dirname(backup), { recursive: true });
          await rename(file, backup);
          undo.push(async () => {
            if (await occupied(file)) throw stale();
            await rename(backup, file);
          });
        }
        if (edit) {
          for (const [target, source] of edit.changes) {
            signal.throwIfAborted();
            const file = await destination(library, target);
            if (
              !retiredSet.has(target) &&
              (await occupied(file + metadataSuffix))
            )
              throw stale();
            const from =
              typeof source === "number"
                ? join(stage, target)
                : join(trash!, source);
            await publishFile(from, file);
            const published = await lstat(file);
            undo.push(async () => {
              const now = await lstat(file);
              if (
                now.ino !== published.ino ||
                now.dev !== published.dev ||
                now.ctimeMs !== published.ctimeMs
              )
                throw stale();
              await unlink(file);
            });
          }
          signal.throwIfAborted();
          await save(edit.files, edit.credits, () => {
            for (const scene of edit.removedScenes)
              catalog.previews.forgetBlendFrames(library.id, scene);
          });
        } else catalog.forgetAsset(library.id, path);
        keepTrash = !!trash;
      } catch (error) {
        // The recovery folder may now hold the only copy of the old JSON.
        if (error instanceof SidecarRecoveryError && trash) keepTrash = true;
        for (const restore of undo.reverse())
          await restore().catch(() => {
            keepTrash = true;
          });
        if (keepTrash)
          throw new ImportError(
            "Could not roll back all files. Check " +
              basename(trash!) +
              " in the library.",
            500,
          );
        throw error;
      }
    });
  } finally {
    if (trash && !keepTrash) await rm(trash, { recursive: true, force: true });
  }
  // Prune empty attachment directories only, never unrelated contents.
  const folder = dirname(join(library.directory, path));
  const empty = new Set<string>();
  for (const item of retired) {
    let dir = dirname(join(library.directory, item));
    while (dir !== folder && dir !== library.directory) {
      empty.add(dir);
      dir = dirname(dir);
    }
  }
  if (!edit && folder !== library.directory) empty.add(folder);
  for (const dir of [...empty].sort((a, b) => b.length - a.length))
    await rmdir(dir).catch(() => {});
  catalog.invalidate(library);
  if (library.drive) {
    library.drive.copies.invalidate(
      new Set([...(edit?.changes.keys() ?? []), ...retired]),
    );
    for (const target of edit?.changes.keys() ?? []) retiredSet.delete(target);
    library.drive.forgetPaths(retiredSet);
  }
  return { trash: trash && basename(trash) };
}

export async function serveFileEdits(
  req: IncomingMessage,
  res: ServerResponse,
  params: URLSearchParams,
  library: Library,
  catalog: Catalog,
  signal: AbortSignal,
) {
  if (req.headers["x-hoard-library"] !== library.id) {
    res.writeHead(409).end("Library changed. Refresh before editing files.");
    return;
  }
  const path = params.get("path") ?? "";
  try {
    const { entries } = await catalog.scan(library);
    const action = params.get("action");
    const current = await inventory(
      library,
      catalog,
      path,
      entries,
      req.method === "POST" && action === "license",
    );
    if (req.method === "GET") {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(current));
      return;
    }
    if (
      req.method !== "POST" ||
      (action !== "save" && action !== "delete" && action !== "license")
    )
      throw invalid();
    const stage = await mkdtemp(join(library.directory, ".hoard-upload-"));
    try {
      const edit = await receive(req, current, stage, action, signal);
      const license =
        edit?.files.licenseFile && assetPaths(path, edit.files).licenseFile;
      if (edit && license && typeof edit.changes.get(license) === "number") {
        const staged = join(stage, license);
        const match = await matchingLicense(
          library,
          catalog,
          license,
          staged,
          edit.licenseFrom,
          signal,
        );
        if (match?.path === license) {
          edit.changes.delete(license);
          edit.retire = edit.retire.filter((item) => item !== license);
        } else if (match) edit.reuse = { match, staged };
      }
      if (edit && action === "save")
        await refreshHdriSizes(library, current, edit, stage);
      const result = await apply(
        library,
        catalog,
        path,
        current,
        edit,
        stage,
        signal,
      );
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(
          JSON.stringify(
            action === "license"
              ? catalog.metadata.get(library.id, path)
              : result,
          ),
        );
    } finally {
      await rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  } catch (error) {
    if (signal.aborted) return;
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof ImportError)
      res.writeHead(error.status).end(error.message);
    else if (error instanceof SidecarRecoveryError)
      res
        .writeHead(500)
        .end(
          "Could not restore the metadata file. Check it before rescanning.",
        );
    else if (error instanceof MetadataError)
      res.writeHead(400).end(error.message);
    else if (error instanceof SidecarConflict)
      res
        .writeHead(409)
        .end("The metadata file changed or is locked. Rescan before retrying.");
    else if (code === "EEXIST")
      res
        .writeHead(409)
        .end("That file already exists. Choose a different name.");
    else if (["EACCES", "EPERM", "EROFS"].includes(code ?? ""))
      res
        .writeHead(403)
        .end("This library needs write access to change files.");
    else
      res
        .writeHead(500)
        .end("Could not update the asset. Check space and folder permissions.");
  }
}
