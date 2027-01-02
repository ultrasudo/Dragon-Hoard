import { extension, rasterFormat } from "./formats";
import {
  canBeHdri,
  canBeToneMapped,
  displayName,
  namedToneMapped,
  suggestHdri,
} from "./hdri";
import { maxPreviews, maxUploadBytes, maxPreviewPixels } from "./limits";
import { identifyMap } from "./materialMaps";
import { materialQuality, resolutionLabels } from "./modelFiles";
import { prepareMaterials, type TextureSize } from "./textureSize";
import type { TextureDrop } from "./textureDrop";

export interface HdriPack {
  detected: boolean;
  primary: File;
  formats: File[];
  toneMapped: File[];
  previews: File[];
  license?: File;
}

const previewName =
  /(?:^|[_. -])(?:previews?|thumb(?:nail)?|cover|render)[_. -]*\d*$/i;
const stem = (file: File) =>
  file.name
    .normalize()
    .toLowerCase()
    .replace(/\.[^.]+$/, "");
const descriptors =
  /(?:[_. -]+(?:hdr|hdri|ldr|tone[_. -]?map(?:ped)?|backplate|\d+k|\d+x\d+|128|256|512|1024|2048|4096|8192|16384))+$/;

function scene(file: File) {
  return stem(file).replace(previewName, "").replace(descriptors, "");
}

function edge(file: File, size?: TextureSize) {
  if (size) return Math.max(size.width, size.height);
  const quality = materialQuality(file.name);
  return (
    resolutionLabels.find((label) => label.quality === quality)?.pixels ?? 0
  );
}

// A manual choice can override weak names or missing headers. Automatic
// detection requires a single environment and no named surface maps.
export async function inspectHdriPack(
  { files, paths }: TextureDrop,
  signal: AbortSignal,
): Promise<HdriPack | undefined> {
  if (!files.some((f) => canBeHdri(f.name))) return;
  // The folder reader excludes non-image files from material imports but
  // retains their paths. Reuse an unambiguous license on the HDRI card.
  const licenses = [...new Set([...files, ...paths.keys()])].filter((f) =>
    /^(?:licen[cs]e|copying)(?:\.(?:txt|pdf|md))?$/i.test(f.name),
  );
  const license = licenses.length === 1 ? licenses[0] : undefined;
  const images = files.filter((f) => f !== license);
  if (!images.every((f) => rasterFormat(f.name))) return;
  const rows = await prepareMaterials(images, "Auto", signal);
  signal.throwIfAborted();
  const candidates = rows
    .filter((row) => canBeHdri(row.file.name))
    .map((row) => ({
      ...row,
      suggested: !!suggestHdri(
        paths.get(row.file) ?? row.path,
        row.dimensions,
        "Auto",
      ),
      pixels: edge(row.file, row.dimensions),
    }));
  const [main] = candidates.sort(
    (a, b) =>
      Number(namedToneMapped(a.file.name)) -
        Number(namedToneMapped(b.file.name)) ||
      Number(b.suggested) - Number(a.suggested) ||
      b.pixels - a.pixels ||
      Number(extension(b.file.name) === "exr") -
        Number(extension(a.file.name) === "exr") ||
      a.file.name.localeCompare(b.file.name),
  );
  if (!main || rows.length !== images.length) return;
  const key = scene(main.file);
  const detected =
    main.suggested &&
    rows.every(({ file }) => {
      if (identifyMap(file.name).map !== "Other") return false;
      const name = stem(file);
      return (
        scene(file) === key ||
        ((!canBeHdri(file.name) || namedToneMapped(file.name)) &&
          (name.match(previewName)?.index === 0 ||
            name.match(displayName)?.index === 0))
      );
    });

  // Tone-mapped panoramas are usable source files. A matching small square
  // image is usually the store thumbnail. Prefer the largest cover first.
  const formats: File[] = [];
  const toneMapped: File[] = [];
  const covers: { file: File; pixels: number }[] = [];
  for (const { file, dimensions } of rows) {
    if (file === main.file) continue;
    const name = stem(file);
    const thumbnail =
      previewName.test(name) ||
      (scene(file) === key &&
        (dimensions ? dimensions.width === dimensions.height : name === key));
    if (
      thumbnail &&
      !displayName.test(name) &&
      /\.(webp|png|jpe?g)$/i.test(file.name) &&
      file.size &&
      file.size <= maxUploadBytes &&
      (!dimensions || dimensions.width * dimensions.height <= maxPreviewPixels)
    )
      covers.push({ file, pixels: edge(file, dimensions) });
    else {
      formats.push(file);
      if (
        namedToneMapped(file.name) ||
        (scene(file) === key &&
          canBeToneMapped(file.name) &&
          !canBeHdri(file.name) &&
          !previewName.test(name) &&
          dimensions &&
          dimensions.width === 2 * dimensions.height)
      )
        toneMapped.push(file);
    }
  }
  covers.sort(
    (a, b) =>
      b.pixels - a.pixels ||
      b.file.size - a.file.size ||
      a.file.name.localeCompare(b.file.name),
  );
  const previews = covers.slice(0, maxPreviews).map((item) => item.file);
  formats.push(...covers.slice(maxPreviews).map((item) => item.file));
  return {
    detected,
    primary: main.file,
    formats,
    toneMapped,
    previews,
    license,
  };
}
