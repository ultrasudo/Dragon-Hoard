import { materialsFor } from "./modelFiles";
import { companions } from "./assetFiles";
import type { Catalog } from "./catalog";
import type { Entry, Library } from "./library";
import { CopyError } from "./offlineFiles";

export type Transfer =
  | { kind: "asset" | "free"; path: string }
  | { kind: "variant"; path: string; variant: string; quality?: string }
  | { kind: "pack"; pack: string }
  | { kind: "all" | "sync" };

export interface Progress {
  path: string;
  index: number;
  count: number;
  done: number;
  total: number;
}

function withMetadata(entries: Entry[]) {
  const paths = new Set<string>();
  for (const entry of entries) {
    paths.add(entry.path);
    if (entry.files)
      for (const file of companions(entry.files)) paths.add(file);
    for (const path of entry.unrealFiles ?? []) paths.add(path);
    for (const path of entry.unityMetadata ?? []) paths.add(path);
  }
  return [...paths];
}

function releasePaths(entry: Entry, copies: Set<string>) {
  const paths = copies.delete(entry.path) ? [entry.path] : [];
  if (entry.files)
    for (const file of companions(entry.files))
      if (copies.delete(file)) paths.push(file);
  for (const path of entry.unrealFiles ?? [])
    if (copies.delete(path)) paths.push(path);
  // Walk from the file back up the tree. Keep each folder GUID while
  // another downloaded asset still uses the folder.
  for (const meta of (entry.unityMetadata ?? []).toReversed()) {
    if (!copies.has(meta)) continue;
    const prefix = meta.slice(0, -5) + "/";
    if (meta !== entry.path + ".meta") {
      for (const other of copies) if (other.startsWith(prefix)) return paths;
    }
    paths.push(meta);
    copies.delete(meta);
  }
  return paths;
}

export async function transfer(
  catalog: Catalog,
  library: Library,
  action: Transfer,
  signal: AbortSignal,
  progress: (value: Progress) => void,
) {
  const drive = library.drive;
  if (!drive || !(await drive.check()))
    throw new CopyError("Reconnect the network drive first.");
  const { entries } = await catalog.scan(library);
  let paths: string[];
  switch (action.kind) {
    case "free":
    case "asset": {
      const entry = entries.find((entry) => entry.path === action.path);
      if (!entry) throw new CopyError("Unknown asset.");
      paths =
        action.kind === "free" &&
        (entry.unityMetadata || entry.unrealFiles || entry.files)
          ? releasePaths(entry, drive.copies.paths())
          : withMetadata([entry]);
      break;
    }
    case "variant": {
      const entry = entries.find((e) => e.path === action.path);
      const files = entry?.files;
      if (
        !entry ||
        !files?.model ||
        (action.variant !== entry.path &&
          !files.formats.includes(action.variant))
      )
        throw new CopyError("Choose a model from this asset.");
      const materials = materialsFor(
        entry.path,
        files.model,
        action.quality ?? null,
      );
      if ((action.quality || files.model.materials.length) && !materials.length)
        throw new CopyError("Choose a material quality from this model.");
      paths = [action.variant, ...materials.map((m) => m.path)];
      if (entry.path === action.variant && entry.unrealFiles)
        paths.push(...entry.unrealFiles);
      if (files.licenseFile) paths.push(files.licenseFile);
      break;
    }
    case "sync":
      paths = [...drive.copies.paths()];
      break;
    case "all":
      paths = withMetadata(entries);
      break;
    case "pack": {
      if (!action.pack || !catalog.packs.has(library.id, action.pack))
        throw new CopyError("Unknown pack.");
      const index = catalog.packs.index(library.id);
      paths = withMetadata(
        entries.filter((entry) => index.include(entry)?.id === action.pack),
      );
      break;
    }
    default:
      throw new CopyError("Unknown transfer.");
  }
  let failed = 0;
  let error = "";
  let last = 0;
  for (const [index, path] of paths.entries()) {
    signal.throwIfAborted();
    function report(done: number, total: number) {
      if (Date.now() - last < 120) return;
      last = Date.now();
      progress({ path, index, count: paths.length, done, total });
    }
    report(0, 0);
    try {
      // Even releasing a copy requires the original to still exist.
      const file = await library.assertFile(path);
      if (action.kind === "free") await drive.copies.free(path, signal);
      else await drive.copies.keep(path, file, signal, report);
    } catch (cause) {
      signal.throwIfAborted();
      if ((cause as NodeJS.ErrnoException).code === "ENOSPC")
        throw new CopyError("Local disk full. Completed copies were kept.");
      failed++;
      if (!error)
        error =
          path +
          " — " +
          (cause instanceof CopyError
            ? cause.message
            : "Check the original and local folder permissions.");
      if (action.kind === "free") break;
    }
  }
  if (failed)
    throw new CopyError(
      (failed > 1 ? failed + " files skipped. " : "") + error,
    );
  return paths.length;
}
