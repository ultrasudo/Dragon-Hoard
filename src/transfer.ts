import { materialsFor } from "./modelFiles";
import {
  groupPaths,
  hasLocalFiles,
  localMembers,
  ownedPaths,
} from "./offlineGroup";
import type { Catalog } from "./catalog";
import type { Entry, Library } from "./library";
import { CopyError } from "./offlineFiles";

export type Transfer =
  | { kind: "asset" | "free"; path: string }
  | { kind: "free-file"; path: string; file: string }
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

// A project can contain thousands of files. Only send the list when the
// user opens the removal dialog, never with every gallery page.
export async function localCopies(
  catalog: Catalog,
  library: Library,
  path: string,
) {
  if (!library.drive) return [];
  const { entries } = await catalog.scan(library);
  const entry = entries.find((item) => item.path === path);
  return entry
    ? [...new Set(localMembers(entry, library.drive.copies.paths()))]
    : [];
}

function releasePaths(entry: Entry, entries: Entry[], copies: Set<string>) {
  const paths = [];
  const license = entry.files?.licenseFile;
  for (const path of ownedPaths(entry)) {
    if (path === license) continue;
    if (copies.delete(path)) paths.push(path);
  }
  // Ignore the document itself when deciding whether another cached asset
  // still needs this shared license.
  if (
    license &&
    copies.delete(license) &&
    !entries.some(
      (other) =>
        other !== entry &&
        other.files?.licenseFile === license &&
        hasLocalFiles(other, copies),
    )
  )
    paths.push(license);
  const cover = entry.cover;
  if (
    cover &&
    copies.has(cover) &&
    !entries.some(
      (other) =>
        other !== entry &&
        other.cover === cover &&
        hasLocalFiles(other, copies),
    )
  ) {
    paths.push(cover);
    copies.delete(cover);
  }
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
  const removing = action.kind === "free" || action.kind === "free-file";
  let paths: string[];
  switch (action.kind) {
    case "free-file": {
      const entry = entries.find((item) => item.path === action.path);
      const copies = drive.copies.paths();
      const members = entry && new Set(localMembers(entry, copies));
      if (!entry || !members?.has(action.file))
        throw new CopyError("Choose a downloaded file from this asset.");
      // Until the last file goes, leave every sibling and the supporting
      // cover and Unity folder metadata in place. The normal release rules
      // retain shared support files while other assets still need them.
      if (members.size === 1) {
        paths = releasePaths(entry, entries, copies);
      } else {
        paths = [action.file];
      }
      break;
    }
    case "free":
    case "asset": {
      const entry = entries.find((entry) => entry.path === action.path);
      if (!entry) throw new CopyError("Unknown asset.");
      paths =
        action.kind === "free"
          ? releasePaths(entry, entries, drive.copies.paths())
          : groupPaths([entry]);
      break;
    }
    case "variant": {
      const entry = entries.find((e) => e.path === action.path);
      const files = entry?.files;
      if (
        entry &&
        (entry.hdri || files?.hdri) &&
        !action.quality &&
        (entry.path === action.variant ||
          files?.formats.includes(action.variant))
      ) {
        paths = [action.variant];
        if (files?.licenseFile) paths.push(files.licenseFile);
        break;
      }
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
      if (
        (action.quality ||
          files.model.primaryMap ||
          files.model.materials.length) &&
        !materials.length
      )
        throw new CopyError("Choose a material quality from this model.");
      paths = materials.map((m) => m.path);
      if (!files.model.primaryMap) paths.unshift(action.variant);
      if (entry.path === action.variant && entry.unrealFiles)
        paths.push(...entry.unrealFiles);
      if (files.licenseFile) paths.push(files.licenseFile);
      if (entry.cover && !paths.includes(entry.cover)) paths.push(entry.cover);
      if (entry.path === action.variant && entry.unityMetadata)
        paths.push(...entry.unityMetadata);
      break;
    }
    case "sync":
      // Refresh replaced originals, but leave copies of retired formats
      // in the offline folder for recovery without requesting them again.
      paths = groupPaths(entries, drive.copies.paths(true));
      break;
    case "all":
      paths = groupPaths(entries);
      break;
    case "pack": {
      if (!action.pack || !catalog.packs.has(library.id, action.pack))
        throw new CopyError("Unknown pack.");
      const index = catalog.packs.index(library.id);
      paths = groupPaths(
        entries.filter((entry) => index.include(entry)?.id === action.pack),
      );
      break;
    }
    default:
      throw new CopyError("Unknown transfer.");
  }
  // A failed check on a late companion must leave the earlier files intact.
  const removals: { path: string; remove: () => Promise<void> }[] = [];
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
      const remote = library.synology;
      if (removing) {
        await library.checkOriginal(path, signal);
        const remove = await drive.copies.prepareRemoval(path, signal);
        if (remove) removals.push({ path, remove });
      } else {
        const source = remote
          ? {
              stat: () => remote.stat(path, signal),
              open: () => remote.open(path, signal),
            }
          : await library.assertFile(path);
        await drive.copies.keep(path, source, signal, report);
      }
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
      if (removing) break;
    }
  }
  if (failed)
    throw new CopyError(
      (failed > 1 ? failed + " files skipped. " : "") + error,
    );
  // Keep the main asset available until its companions have been released.
  for (const { path, remove } of removals.reverse()) {
    signal.throwIfAborted();
    try {
      await library.checkOriginal(path, signal);
      await remove();
    } catch (cause) {
      signal.throwIfAborted();
      throw new CopyError(
        path +
          " — " +
          (cause instanceof CopyError
            ? cause.message
            : "Could not remove this copy. Check the original and local folder permissions."),
      );
    }
  }
  return paths.length;
}
