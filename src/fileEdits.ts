import { assetKind } from "./formats";
import { assetPaths, type AssetFiles } from "./assetFiles";
import { learningItems } from "./learning";

// The order is shared by the inspector and the streaming upload reader.
// The preview editor owns existing previews. Material reimports can append new
// previews after this list, without moving or replacing any existing preview.
export function editablePaths(path: string, files: AssetFiles) {
  const paths = assetPaths(path, files);
  return [
    path,
    ...paths.formats,
    ...(paths.licenseFile ? [paths.licenseFile] : []),
    ...(paths.model?.materials.map((m) => m.path) ?? []),
    ...learningItems(paths.learning),
  ];
}

export interface StoredFile {
  path: string;
  name: string;
  size: number;
  missing: boolean;
}
export interface FileInventory {
  version: string;
  files: AssetFiles;
  items: StoredFile[];
  affected: string[];
}

export interface StoredMaterial {
  path: string;
  files: AssetFiles;
  hashes: Record<string, string>;
  // File Station can compare originals but cannot atomically edit them.
  version?: string;
}

export type FileChanges = Pick<
  AssetFiles,
  "formats" | "licenseFile" | "model" | "learning" | "toneMapped"
>;

export function fileEditorTitle(path: string) {
  const kind = assetKind(path);
  return kind === "Books" || kind === "Video"
    ? "Edit files & resources"
    : "Edit files & textures";
}

export function editBody(
  version: string,
  files?: FileChanges,
  items: (File | Pick<StoredFile, "path">)[] = [],
  previews: File[] = [],
) {
  const parts: File[] = [];
  const sources = items.map((item) => {
    if (!(item instanceof File)) return item.path;
    parts.push(item);
    return item.size;
  });
  const addPreviews = previews.length
    ? previews.map((file) => file.name)
    : undefined;
  for (const file of previews) sources.push(file.size);
  const prefix = new Blob([
    JSON.stringify({ version, files, sources, addPreviews }),
  ]);
  return { body: new Blob([prefix, ...parts, ...previews]), size: prefix.size };
}
