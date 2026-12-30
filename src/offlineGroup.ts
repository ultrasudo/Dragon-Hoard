import { companions } from "./assetFiles";
import type { Entry } from "./library";

// Only files owned by this asset make it appear under Local only. A folder
// GUID or a shared cover can already be present for another downloaded asset.
export function* ownedPaths(entry: Entry) {
  yield entry.path;
  if (entry.files) yield* companions(entry.files);
  if (entry.unrealFiles) yield* entry.unrealFiles;
}

export function hasLocalFiles(entry: Entry, copies: Set<string>) {
  if (!copies.size) return false;
  if (copies.has(entry.path)) return true;
  if (entry.unrealFiles?.some((path) => copies.has(path))) return true;
  return (
    !!entry.files && companions(entry.files).some((path) => copies.has(path))
  );
}

export function groupPaths(entries: Entry[]) {
  const paths = new Set<string>();
  for (const entry of entries) {
    for (const path of ownedPaths(entry)) paths.add(path);
    if (entry.cover) paths.add(entry.cover);
    for (const meta of entry.unityMetadata ?? []) paths.add(meta);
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
    missingUnreal: !!entry.unrealFiles?.some((path) => !copies.has(path)),
  };
}
