import { rasterFormat } from "./formats";
import { identifyMap, type MapRole } from "./materialMaps";
import {
  materialQualities,
  materialQuality,
  type MaterialInput,
  type ModelUpload,
} from "./modelFiles";
import { prepareMaterials } from "./textureSize";

export type TextureRow = MaterialInput<File> & { group: string; map: MapRole };

export async function sortTextures(
  files: File[],
  signal?: AbortSignal,
): Promise<TextureRow[]> {
  if (files.some((file) => !rasterFormat(file.name)))
    throw new Error(
      "Select only texture images for a material. Import other files separately.",
    );
  const textures = await prepareMaterials(files, "Auto", signal);
  if (textures.length !== files.length)
    throw new Error("Remove hidden files and try again.");
  const groups = new Map<string, string>();
  return textures.map(({ file, path, dimensions }) => {
    const { name, map } = identifyMap(path);
    const key = name.normalize().toLowerCase();
    if (!groups.has(key)) groups.set(key, name);
    return {
      file,
      path: file.name,
      dimensions,
      group: groups.get(key)!,
      map,
      quality: materialQuality(path, dimensions),
    };
  });
}

// Keep one real file at the root, just like other imports. Prefer a color
// map for the card and keep every original name, including repeated sizes.
export function materialUpload(
  name: string,
  rows: TextureRow[],
): { primary: File; model: ModelUpload } {
  const rank = (row: TextureRow) =>
    (row.map === "Base color" ? 0 : materialQualities.length) +
    materialQualities.indexOf(row.quality);
  const first = rows.reduce((best, row) =>
    rank(row) < rank(best) ? row : best,
  );
  return {
    primary: first.file,
    model: {
      primaryMap: { name, quality: first.quality, map: first.map },
      variants: [],
      materials: rows.filter((row) => row !== first),
    },
  };
}
