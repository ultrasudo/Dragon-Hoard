import type { Entry } from "./library";
import type { Material, MaterialQuality } from "./modelFiles";
import type { TextureSize } from "./textureSize";
import { identifyMap } from "./materialMaps";

export const canBeHdri = (path: string) => /\.(exr|hdr|tiff?)$/i.test(path);

export const toneMappedExtensions = [
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
  ".tif",
  ".tiff",
];
export const canBeToneMapped = (path: string) =>
  toneMappedExtensions.some((ext) => path.toLowerCase().endsWith(ext));

// Folder names must not promote every image in an environment pack.
export const displayName =
  /(?:^|[_. -])(?:tone[_. -]?map(?:ped)?|ldr|backplate)(?:[_. -]|$)/i;
export function namedToneMapped(path: string) {
  return (
    canBeToneMapped(path) &&
    displayName.test(path.slice(path.lastIndexOf("/") + 1))
  );
}

// EXR is also common for individual PBR maps. Let clear map names override
// environment hints, including when the user picked Shared.
export function hdriCandidate(path: string) {
  return canBeHdri(path) && identifyMap(path).map === "Other";
}

export function suggestHdri(
  path: string,
  dimensions: TextureSize | undefined,
  choice: MaterialQuality | "Auto",
) {
  if (!hdriCandidate(path) || (choice !== "Auto" && choice !== "Shared"))
    return false;
  const name = path.slice(path.lastIndexOf("/") + 1);
  return (
    /\.hdr$/i.test(name) ||
    /hdri\d*(?:[_. -]|$)|[_. -]hdr\.exr$/i.test(name) ||
    /(^|[/_. -])(hdri|environment|env|sky|skybox|panorama)([/_. -]|$)/i.test(
      path,
    ) ||
    (dimensions && dimensions.width === dimensions.height * 2) ||
    (choice === "Shared" && /\.exr$/i.test(name))
  );
}

export function validHdri({ path, quality, hdri }: Material) {
  if (hdri === undefined) return true;
  if (quality !== "Shared" || !canBeHdri(path)) return false;
  if (hdri === true) return true;
  return (
    !!hdri &&
    Object.keys(hdri).length === 2 &&
    [hdri.width, hdri.height].every(
      (edge) => Number.isSafeInteger(edge) && edge > 0,
    )
  );
}

// Some stores reuse one basename at every resolution. Keep the original
// reference working and give each additional size its own subfolder.
export function separateHdriSizes<T extends Material>(materials: T[]): T[] {
  const first = new Map<string, string>();
  return materials.map((item) => {
    if (!item.hdri || item.hdri === true) return item;
    const key = item.path.normalize().toLowerCase();
    const size = item.hdri.width + "x" + item.hdri.height;
    if (!first.has(key)) first.set(key, size);
    if (first.get(key) === size) return item;
    const offset = item.path.lastIndexOf("/") + 1;
    const path =
      item.path.slice(0, offset) + size + "/" + item.path.slice(offset);
    return { ...item, path };
  });
}

const resolution = String.raw`(?:\d+k|\d+x\d+|128|256|512|1024|2048|4096|8192|16384)`;
const sizeFolder = new RegExp("(^|/)" + resolution + "/(?=.)", "g");
const sizeSuffix = new RegExp("[_. -]+" + resolution + "$");

function environmentKey(path: string) {
  const stem = path
    .normalize()
    .toLowerCase()
    .replace(/\.[^./]+$/, "");
  // Keep separate scenes apart, including identically named maps in distinct
  // directories. Ignore a resolution folder or suffix such as Forest_4K.
  const key = stem.replace(sizeFolder, "$1").replace(sizeSuffix, "");
  return key || stem;
}

// Link only listed files that are still on disk. The owner's sidecar remains
// the source of truth and all downloads use the original library paths.
export function linkedHdris(owner: Entry, byPath: Map<string, Entry>) {
  type Card = Required<Pick<Entry, "path" | "name" | "files" | "hdri">> &
    Pick<Entry, "cover" | "savedViews">;
  const cards = new Map<string, Card>();
  for (const { path, hdri } of owner.files?.model?.materials ?? []) {
    if (!hdri) continue;
    const file = byPath.get(path);
    if (!file) continue;
    const key = environmentKey(path);
    const label = hdri === true ? file.name : hdri.width + " × " + hdri.height;
    const card = cards.get(key);
    if (card) {
      card.files.formats.push(path);
      card.hdri.resolutions[path] = label;
    } else {
      cards.set(key, {
        cover: file.cover,
        savedViews: file.savedViews,
        name: file.name,
        path,
        files: { formats: [], previews: [] },
        hdri: { owner: owner.path, resolutions: { [path]: label } },
      });
    }
  }
  return cards.values();
}
