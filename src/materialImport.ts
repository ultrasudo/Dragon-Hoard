import { rasterFormat } from "./formats";
import { identifyMap, mapRoles, type MapRole } from "./materialMaps";
import {
  materialQualities,
  materialQuality,
  type MaterialInput,
  type ModelUpload,
} from "./modelFiles";
import { prepareMaterials } from "./textureSize";

export type TextureRow = MaterialInput<File> & { group: string; map: MapRole };

export function compareTextures(a: TextureRow, b: TextureRow) {
  return (
    materialQualities.indexOf(a.quality) -
      materialQualities.indexOf(b.quality) ||
    mapRoles.indexOf(a.map) - mapRoles.indexOf(b.map) ||
    a.path.localeCompare(b.path)
  );
}

export async function sortTextures(
  files: File[],
  signal?: AbortSignal,
  paths?: ReadonlyMap<File, string>,
): Promise<TextureRow[]> {
  if (files.some((file) => !rasterFormat(file.name)))
    throw new Error(
      "Select only texture images for a material. Import other files separately.",
    );
  const textures = await prepareMaterials(files, "Auto", signal);
  if (textures.length !== files.length)
    throw new Error("Remove hidden files and try again.");
  const groups = new Map<string, string>();
  const rows = textures.map(({ file, path: relative, dimensions }) => {
    const path = paths?.get(file) ?? relative;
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
  // Some sets use Tile.png beside Tile_normal.png without a color suffix.
  // Only infer color when exactly one image is unlabelled at this size.
  const bySize = new Map<string, TextureRow[]>();
  for (const row of rows) {
    const key = row.quality + "/" + row.group;
    const set = bySize.get(key) ?? [];
    set.push(row);
    bySize.set(key, set);
  }
  for (const set of bySize.values()) {
    if (set.length < 2 || set.some((row) => row.map === "Base color")) continue;
    const unknown = set.filter((row) => row.map === "Other");
    if (unknown.length === 1) unknown[0].map = "Base color";
  }
  return rows;
}

// Keep one real file at the root, just like other imports. Prefer a color
// map for the card and keep every original name, including repeated sizes.
export function materialUpload(
  name: string,
  rows: TextureRow[],
): { primary: File; model: ModelUpload } {
  const sorted = [...rows].sort(compareTextures);
  const first = sorted.find((row) => row.map === "Base color") ?? sorted[0];
  return {
    primary: first.file,
    model: {
      primaryMap: { name, quality: first.quality, map: first.map },
      variants: [],
      materials: sorted.filter((row) => row !== first),
    },
  };
}
