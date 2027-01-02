import { companions } from "./assetFiles";
import type { Entry } from "./library";

// Only files owned by this asset make it appear under Local only. A folder
// GUID or a shared cover can already be present for another downloaded asset.
export function* ownedPaths(entry: Entry) {
  yield entry.path;
  if (entry.files) yield* companions(entry.files);
  if (entry.unrealFiles) yield* entry.unrealFiles;
}

// A linked HDRI can inherit its parent's license. That document alone does
// not make the HDRI local and must not be removable from the child card.
export function* localMembers(entry: Entry, copies: Set<string>) {
  if (!copies.size) return;
  const inherited = entry.hdri?.inheritedLicense && entry.files?.licenseFile;
  for (const path of ownedPaths(entry))
    if (path !== inherited && copies.has(path)) yield path;
}

export function hasLocalFiles(entry: Entry, copies: Set<string>) {
  return !localMembers(entry, copies).next().done;
}

export function groupPaths(entries: Entry[], only?: ReadonlySet<string>) {
  const paths = new Set<string>();
  function add(path: string) {
    if (!only || only.has(path)) paths.add(path);
  }
  for (const entry of entries) {
    for (const path of ownedPaths(entry)) add(path);
    if (entry.cover) add(entry.cover);
    for (const meta of entry.unityMetadata ?? []) add(meta);
  }
  return [...paths];
}

// Send counts to the inspector instead of every path in a large project.
export function partialCopy(entry: Entry, copies: Set<string>) {
  const group = groupPaths([entry]);
  const local = group.filter((path) => copies.has(path));
  if (!local.length || local.length === group.length) return;
  return {
    count: local.length,
    total: group.length,
    first: local[0],
    missingUnreal:
      !!entry.unrealFiles &&
      (!copies.has(entry.path) ||
        entry.unrealFiles.some((path) => !copies.has(path))),
  };
}
