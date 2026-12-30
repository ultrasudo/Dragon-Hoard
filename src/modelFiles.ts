import { assetKind, extension } from "./formats";

export const modelQualities = [
  "Default",
  "Raw",
  "High",
  "Medium",
  "Low",
] as const;
export const materialQualities = [
  "Shared",
  "Raw",
  "High",
  "Medium",
  "Low",
  "16K",
  "8K",
  "4K",
  "2K",
  "1K",
  "512",
] as const;
export const archiveFormats = [
  "ZIP",
  "FBX",
  "glTF",
  "Unreal",
  "GLB",
  "OBJ",
  "USDZ",
  "Blender",
] as const;

export interface Variant {
  name: string;
  format: string;
  quality: (typeof modelQualities)[number];
}
export type MaterialQuality = (typeof materialQualities)[number];
export interface Material {
  quality: MaterialQuality;
  path: string;
}
export interface ModelFiles {
  variants: Variant[];
  materials: Material[];
}
export interface ModelUpload extends ModelFiles {
  materials: (Material & { file: File })[];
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

export function materialQuality(path: string): MaterialQuality {
  const quality = qualityOf(path);
  if (quality !== "Default") return quality;
  const parts = tokens(path);
  return (
    materialQualities.find((q) => parts.includes(q.toLowerCase())) ?? "Shared"
  );
}

export function suggestVariant(name: string): Variant {
  const ext = extension(name);
  let format =
    ext === "gltf" ? "glTF" : ext === "blend" ? "Blender" : ext.toUpperCase();
  if (ext === "zip") {
    const parts = tokens(name);
    if (parts.some((part) => ["ue", "ue4", "ue5", "unreal"].includes(part)))
      format = "Unreal";
    else
      format =
        archiveFormats.find(
          (f) => f !== "ZIP" && parts.includes(f.toLowerCase()),
        ) ?? "ZIP";
  }
  return { name, format, quality: qualityOf(name) };
}

export function isModel(variant: Variant) {
  return (
    assetKind(variant.name) === "3D models" ||
    (extension(variant.name) === "zip" && variant.format !== "ZIP")
  );
}

export function variantFor(model: ModelFiles | undefined, name: string) {
  return model?.variants.find((v) => v.name === name) ?? suggestVariant(name);
}

// Entries have library-relative paths. Export shared files beside the
// chosen level, letting a more specific version replace a shared default.
export function materialsFor(
  asset: string,
  model: ModelFiles,
  level: string | null,
) {
  if (!model.materials.some((m) => m.quality === level)) return [];
  const root = asset.slice(0, asset.lastIndexOf("/") + 1) + "Materials/";
  const files = new Map<string, Material & { name: string }>();
  for (const item of model.materials) {
    if (item.quality !== level && item.quality !== "Shared") continue;
    const name = item.path.slice(root.length + item.quality.length + 1);
    const key = name.normalize().toLowerCase();
    if (!files.has(key) || item.quality === level)
      files.set(key, { ...item, name });
  }
  return [...files.values()];
}

export function checkModel(
  model: ModelFiles,
  formats: string[],
  valid: (name: string) => boolean,
  primary: string,
) {
  const invalid = new Error(
    "Check model variants, material names and quality levels.",
  );
  if (
    !Array.isArray(model.variants) ||
    !Array.isArray(model.materials) ||
    Object.keys(model).some((k) => k !== "variants" && k !== "materials")
  )
    throw invalid;
  const allowed = new Set([primary, ...formats]);
  const names = new Set<string>();
  for (const variant of model.variants) {
    const { name, format, quality } = variant;
    if (
      typeof name !== "string" ||
      !valid(name) ||
      names.has(name) ||
      !allowed.has(name) ||
      !modelQualities.includes(quality) ||
      Object.keys(variant).some(
        (k) => !["name", "format", "quality"].includes(k),
      ) ||
      (extension(name) === "zip"
        ? !archiveFormats.some((f) => f === format)
        : assetKind(name) !== "3D models" ||
          format !== suggestVariant(name).format)
    )
      throw invalid;
    names.add(name);
  }
  if (!model.variants.some(isModel)) throw invalid;
  const used = new Set<string>();
  const allFiles = new Set<string>();
  const allFolders = new Set<string>();
  const reserved = new Set(
    [...allowed].map((n) => n.normalize().toLowerCase()),
  );
  for (const item of model.materials) {
    const { quality, path } = item;
    if (
      !materialQualities.includes(quality) ||
      typeof path !== "string" ||
      Object.keys(item).some((k) => k !== "quality" && k !== "path")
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
    if (allFolders.has(key) || used.has(quality + key)) throw invalid;
    allFiles.add(key);
    used.add(quality + key);
  }
}
