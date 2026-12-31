import { assetPaths, type AssetFiles } from "./assetFiles";

// The order is shared by the inspector and the streaming upload reader.
// Previews have a separate editor and are never part of a file edit.
export function editablePaths(path: string, files: AssetFiles) {
  const paths = assetPaths(path, files);
  return [
    path,
    ...paths.formats,
    ...(paths.licenseFile ? [paths.licenseFile] : []),
    ...(paths.model?.materials.map((m) => m.path) ?? []),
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

export type FileChanges = Pick<AssetFiles, "formats" | "licenseFile" | "model">;
