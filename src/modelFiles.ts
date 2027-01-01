import { materialRoot, usdLayer } from "./materialLayout";
import type { ImportFile } from "./inboxFiles";
import type { Entry } from "./library";
import type { TextureSize } from "./textureSize";
import { validHdri } from "./hdri";
import {
  assetKind,
  extension,
  isArchive,
  rasterFormat,
  substanceFormat,
} from "./formats";
import { mapRoles, type MapRole } from "./materialMaps";

export const modelQualities = [
  "Default",
  "Raw",
  "High",
  "Medium",
  "Low",
] as const;
const materialResolutions = [
  "16K",
  "8K",
  "4K",
  "2K",
  "1K",
  "512",
  "256",
  "128",
] as const;
export const materialQualities = [
  "Shared",
  "Raw",
  "High",
  "Medium",
  "Low",
  ...materialResolutions,
] as const;
export const resolutionLabels = materialResolutions.map((quality) => {
  const pixels = parseInt(quality, 10) * (quality.endsWith("K") ? 1024 : 1);
  return {
    quality,
    pixels,
    labels: [quality.toLowerCase(), String(pixels), `${pixels}x${pixels}`],
  };
});
export const archiveFormats = [
  "FBX",
  "glTF",
  "Unreal",
  "Unreal project",
  "GLB",
  "OBJ",
  "USDZ",
  "Blender",
] as const;

export const projections = ["UV mapping", "Triplanar", "Planar"] as const;

export interface Variant {
  name: string;
  format: string;
  quality: (typeof modelQualities)[number];
  projection?: (typeof projections)[number];
}
export type MaterialQuality = (typeof materialQualities)[number];
export interface Material {
  quality: MaterialQuality;
  path: string;
  hdri?: true | TextureSize;
  map?: MapRole;
  // A Substance input keeps its path relative to the graph on disk and in ZIPs.
  dependency?: true;
}
export function materialMetadata({
  quality,
  path,
  hdri,
  map,
  dependency,
}: Material): Material {
  return {
    quality,
    path,
    ...(hdri && { hdri }),
    ...(map && { map }),
    ...(dependency && { dependency }),
  };
}
export interface ModelFiles {
  materialSet?: string;
  primaryMap?: { name: string; quality: MaterialQuality; map: MapRole };
  variants: Variant[];
  materials: Material[];
}
export interface MaterialInput<T> extends Material {
  file: T;
  dimensions?: TextureSize;
}
export interface ModelUpload extends ModelFiles {
  materials: MaterialInput<ImportFile>[];
}

function tokens(name: string) {
  return name
    .replace(/\.[^.\/]+$/, "")
    .toLowerCase()
    .split(/[-_. /]+/);
}

export function qualityOf(name: string): Variant["quality"] {
  for (const part of tokens(name).reverse()) {
    if (part === "mid" || part === "medium") return "Medium";
    if (part === "high") return "High";
    if (part === "low") return "Low";
    if (part === "raw") return "Raw";
  }
  return "Default";
}

export function materialQuality(
  path: string,
  dimensions?: TextureSize,
): MaterialQuality {
  if (dimensions) {
    const edge = Math.max(dimensions.width, dimensions.height);
    return (
      resolutionLabels.find(({ pixels }) => pixels === edge)?.quality ??
      "Shared"
    );
  }
  const quality = qualityOf(path);
  if (quality !== "Default") return quality;
  const parts = tokens(path).map((part) =>
    part.replace(/^(?:png|exr|jpe?g|tiff?|tga|dds|webp)(?=\d)/, ""),
  );
  if (parts.includes("shared")) return "Shared";
  return (
    resolutionLabels.find(({ labels }) =>
      labels.some((label) => parts.includes(label)),
    )?.quality ?? "Shared"
  );
}

export function suggestVariant(name: string): Variant {
  const ext = extension(name);
  if (substanceFormat(name)) {
    const parts = tokens(name);
    const projection = projections.find((value) =>
      parts.includes(value === "UV mapping" ? "uv" : value.toLowerCase()),
    );
    return { name, format: ext.toUpperCase(), quality: "Default", projection };
  }
  let format =
    ext === "gltf" ? "glTF" : ext === "blend" ? "Blender" : ext.toUpperCase();
  if (isArchive(name)) {
    const parts = tokens(name);
    const engine = parts.some((part) =>
      ["ue", "ue4", "ue5", "unreal"].includes(part),
    );
    if (
      parts.includes("uproject") ||
      parts.includes("unrealproject") ||
      (engine && parts.includes("project"))
    )
      format = "Unreal project";
    else if (engine) format = "Unreal";
    else
      format =
        archiveFormats.find((f) => parts.includes(f.toLowerCase())) ??
        ext.toUpperCase();
  }
  return { name, format, quality: qualityOf(name) };
}

export function isModel(variant: Variant) {
  return (
    assetKind(variant.name) === "3D models" ||
    (isArchive(variant.name) &&
      variant.format !== extension(variant.name).toUpperCase())
  );
}

// Keep original filenames. Only variants with a repeated name need a
// quality or projection subfolder. The primary stays at the asset root.
export function planVariants<T extends { name: string }>(
  rows: { file: T; variant: Variant }[],
  primary: T,
  destination: string,
) {
  const names = new Set<string>();
  const duplicate = new Set<string>();
  const levels = new Set<string>();
  const variants = new Map<T, Variant>();
  let conflict = "";
  for (const { file, variant } of rows) {
    const name = file === primary ? destination : file.name;
    const key = name.normalize().toLowerCase();
    if (names.has(key)) duplicate.add(key);
    names.add(key);
    const level = (variant.projection ?? variant.quality) + "/" + key;
    if (levels.has(level))
      conflict = substanceFormat(name)
        ? name + " appears twice. Choose a different projection for one file."
        : name +
          " appears twice at the same model quality. Choose a different quality for one file.";
    levels.add(level);
    variants.set(file, { ...variant, name });
  }
  for (const [file, variant] of variants) {
    if (
      file !== primary &&
      duplicate.has(variant.name.normalize().toLowerCase())
    )
      variant.name =
        (variant.projection ?? variant.quality) + "/" + variant.name;
  }
  return { variants, conflict, repeated: duplicate.size > 0 };
}

export function variantFor(
  model: ModelFiles | undefined,
  asset: string,
  path: string,
) {
  const name = path.split("/").pop()!;
  const folder = asset.slice(0, asset.lastIndexOf("/") + 1) + "Formats/";
  const key =
    path === asset || model?.materialSet ? name : path.slice(folder.length);
  const variant = model?.variants.find((v) => v.name === key);
  return variant ? { ...variant, name } : suggestVariant(name);
}

// Entries have library-relative paths. Export shared files beside the
// chosen level, letting a more specific version replace a shared default.
export function materialsFor(
  asset: string,
  model: ModelFiles,
  level: string | null,
) {
  const primary = model.primaryMap;
  if (
    primary?.quality !== level &&
    !model.materials.some((m) => m.quality === level)
  )
    return [];
  const folder = materialRoot(asset, model.materialSet);
  const files = new Map<string, Material & { name: string }>();
  if (primary && (primary.quality === level || primary.quality === "Shared")) {
    const name = asset.split("/").pop()!;
    files.set(name.normalize().toLowerCase(), {
      ...primary,
      path: asset,
      name,
    });
  }
  for (const item of model.materials) {
    if (item.quality !== level && item.quality !== "Shared") continue;
    const root =
      model.materialSet || item.dependency
        ? folder
        : folder + "Materials/" + item.quality + "/";
    const name = item.path.slice(root.length);
    const key = name.normalize().toLowerCase();
    if (!files.has(key) || item.quality === level)
      files.set(key, { ...item, name });
  }
  return [...files.values()];
}

// Downloads and Blender should see exactly the same registered attachments.
export function variantMaterials(
  entry: Entry | undefined,
  variant: string,
  quality: string | null,
) {
  if (
    !entry?.files?.model ||
    !variant ||
    (entry.path !== variant && !entry.files.formats.includes(variant))
  )
    throw new Error("Unknown model");
  const materials = materialsFor(entry.path, entry.files.model, quality);
  if (!materials.length) throw new Error("Unknown material set");
  return materials;
}

function validVariantFormat(file: string, { format, quality }: Variant) {
  if (isArchive(file))
    return (
      format === extension(file).toUpperCase() ||
      archiveFormats.some((f) => f === format)
    );
  if (substanceFormat(file))
    return quality === "Default" && format === extension(file).toUpperCase();
  return (
    assetKind(file) === "3D models" && format === suggestVariant(file).format
  );
}

// Graph inputs live beside the source. Leave the attachment directories
// to their own editors, including each reserved map quality under Materials.
export function reservedDependencyPath(path: string) {
  const [folder, level] = path.normalize().toLowerCase().split("/");
  if (folder === "materials")
    return !level || materialQualities.some((q) => q.toLowerCase() === level);
  return ["formats", "license", "previews"].includes(folder);
}

export function checkModel(
  model: ModelFiles,
  formats: string[],
  valid: (name: string) => boolean,
  primary: string,
) {
  const invalid = new Error(
    "Check file formats, projections, material names and quality levels.",
  );
  if (
    !Array.isArray(formats) ||
    !Array.isArray(model.variants) ||
    !Array.isArray(model.materials) ||
    Object.keys(model).some(
      (k) =>
        !["variants", "materials", "primaryMap", "materialSet"].includes(k),
    )
  )
    throw invalid;
  const allowed = new Set([primary, ...formats]);
  const names = new Set<string>();
  const levels = new Set<string>();
  for (const variant of model.variants) {
    const { name, format, quality, projection } = variant;
    if (
      typeof name !== "string" ||
      !modelQualities.includes(quality) ||
      (projection !== undefined &&
        (!substanceFormat(name) || !projections.includes(projection)))
    )
      throw invalid;
    // Only a known quality or projection can precede a variant filename.
    const folder = projection ?? quality;
    const file = name.startsWith(folder + "/")
      ? name.slice(folder.length + 1)
      : name;
    const key = folder + "/" + file.normalize().toLowerCase();
    if (
      !valid(file) ||
      levels.has(key) ||
      names.has(name) ||
      !allowed.has(name) ||
      Object.keys(variant).some(
        (k) => !["name", "format", "quality", "projection"].includes(k),
      ) ||
      !validVariantFormat(file, variant)
    )
      throw invalid;
    names.add(name);
    levels.add(key);
  }
  if (
    model.materialSet !== undefined &&
    (typeof model.materialSet !== "string" ||
      !valid(model.materialSet) ||
      !(substanceFormat(primary) || usdLayer(primary)) ||
      !names.has(primary))
  )
    throw invalid;
  const first = model.primaryMap;
  if (
    first !== undefined &&
    (!first ||
      !rasterFormat(primary) ||
      model.variants.length ||
      typeof first.name !== "string" ||
      !valid(first.name) ||
      !materialQualities.includes(first.quality) ||
      !mapRoles.includes(first.map) ||
      Object.keys(first).some((k) => !["name", "quality", "map"].includes(k)))
  )
    throw invalid;
  const hasMain = substanceFormat(primary)
    ? names.has(primary)
    : first ||
      assetKind(primary) === "Materials" ||
      model.variants.some(isModel);
  if (!hasMain) throw invalid;
  const used = new Set<string>();
  const allFiles = new Set<string>();
  const allFolders = new Set<string>();
  const dependencies = new Set<string>();
  const reserved = new Set(
    (first ? formats : [...allowed]).map((n) =>
      n.split("/").pop()!.normalize().toLowerCase(),
    ),
  );
  if (first) {
    const key = "/" + primary.normalize().toLowerCase();
    used.add(first.quality + key);
    allFiles.add(key);
  }
  for (const item of model.materials) {
    const { quality, path } = item;
    if (
      !materialQualities.includes(quality) ||
      typeof path !== "string" ||
      !validHdri(item) ||
      (item.map !== undefined &&
        (!mapRoles.includes(item.map) || !rasterFormat(path) || item.hdri)) ||
      (item.dependency !== undefined &&
        (item.dependency !== true ||
          !substanceFormat(primary) ||
          quality !== "Shared" ||
          item.map ||
          item.hdri ||
          reservedDependencyPath(path))) ||
      (first && !item.map) ||
      Object.keys(item).some(
        (k) => !["quality", "path", "hdri", "map", "dependency"].includes(k),
      )
    )
      throw invalid;
    const parts = path.split("/");
    if (
      parts.length > 64 ||
      !parts.every(valid) ||
      reserved.has(parts[0].normalize().toLowerCase())
    )
      throw invalid;
    let key = "";
    for (const [index, part] of parts.entries()) {
      key += "/" + part.normalize().toLowerCase();
      if (index < parts.length - 1) {
        if (allFiles.has(key)) throw invalid;
        allFolders.add(key);
      }
    }
    // A per-quality map can override an exported shared map, never a linked input.
    if (
      allFolders.has(key) ||
      used.has(quality + key) ||
      dependencies.has(key) ||
      ((item.dependency || model.materialSet) && allFiles.has(key))
    )
      throw invalid;
    if (item.dependency) dependencies.add(key);
    allFiles.add(key);
    used.add(quality + key);
  }
  return names;
}
