import { canBeHdri, canBeToneMapped, namedToneMapped } from "./hdri";
import { materialRoot, setFile, usdLayer } from "./materialLayout";
import type { UnrealFile } from "./unrealImport";
import { unrealProject } from "./unreal";
import type { ImportFile } from "./inboxFiles";
import { previewTypes } from "./artwork";
import {
  checkModel,
  materialMetadata,
  type ModelFiles,
  type ModelUpload,
} from "./modelFiles";
import { mediaType, substanceFormat } from "./formats";
import { maxPreviews } from "./limits";
import {
  checkLearning,
  learningItems,
  learningNames,
  type LearningFiles,
  type LearningUpload,
} from "./learning";

// Only relative names are stored in JSON. A moved folder stays self-contained.
export interface AssetFiles {
  formats: string[];
  previews: string[];
  licenseFile?: string;
  // Standalone environment, independent of any model-owned HDRI links.
  hdri?: true;
  // References into formats. Keep one original, one transfer and one disk path.
  toneMapped?: string[];
  model?: ModelFiles;
  learning?: LearningFiles;
}
// A license, preview or material can be cached without its mesh. Only a
// downloaded version should take over when the preferred file goes offline.
export function selectVersion(
  primary: string,
  formats: string[],
  preferred: string,
  localFiles?: string[],
) {
  const local = localFiles && new Set(localFiles);
  const versions = [primary, ...formats].filter(
    (path) => !local || local.has(path),
  );
  const path = versions.includes(preferred)
    ? preferred
    : (versions[0] ?? primary);
  return { path, versions };
}

export function checkFiles(
  value: AssetFiles,
  valid: (name: string) => boolean,
  primary: string,
) {
  function names(list: string[], validated?: Set<string>) {
    if (
      !Array.isArray(list) ||
      list.some(
        (name) =>
          typeof name !== "string" || (!valid(name) && !validated?.has(name)),
      )
    )
      throw new Error(
        "Choose valid filenames without reserved suffixes or folders.",
      );
    if (
      new Set(list.map((name) => name.normalize().toLowerCase())).size !==
      list.length
    )
      throw new Error("Two files have the same name. Rename one or remove it.");
  }
  const variants =
    value.model === undefined
      ? undefined
      : checkModel(value.model, value.formats, valid, primary);
  names(value.formats, variants);
  names(value.previews);
  if (value.licenseFile !== undefined) names([value.licenseFile]);
  if (
    value.hdri !== undefined &&
    (value.hdri !== true ||
      !canBeHdri(primary) ||
      value.model ||
      value.learning)
  )
    throw new Error("Choose an EXR, HDR or TIFF file as the main HDRI.");
  if (value.learning !== undefined) {
    if (value.model) throw new Error("A model cannot also be a tutorial.");
    checkLearning(value.learning, primary, valid);
  }
  if (value.toneMapped !== undefined) {
    names(value.toneMapped);
    if (
      !value.hdri ||
      value.toneMapped.some(
        (name) => !canBeToneMapped(name) || !value.formats.includes(name),
      )
    )
      throw new Error("Choose a tone-mapped image attached to this HDRI.");
  }
  if (
    value.previews.length > maxPreviews ||
    value.previews.some((name) => !previewTypes.includes(mediaType(name)))
  )
    throw new Error(
      "Choose up to " + maxPreviews + " PNG, JPEG, WebP, MP4 or WebM previews.",
    );
  if (
    Object.keys(value).some(
      (key) =>
        ![
          "formats",
          "previews",
          "licenseFile",
          "model",
          "learning",
          "hdri",
          "toneMapped",
        ].includes(key),
    )
  )
    throw new Error("Unknown attachment type.");
}

export function assetPaths(primary: string, files: AssetFiles): AssetFiles {
  const set = files.model?.materialSet;
  const folder = materialRoot(primary, set);
  const inputs = set ? folder + "Substances/" + set + "/" : folder;
  // Older HDRI packs stored the display images as ordinary alternate files.
  // An explicit empty list means the artist removed those assignments.
  const toneMapped =
    files.hdri && (files.toneMapped ?? files.formats.filter(namedToneMapped));
  return {
    ...(files.hdri && { hdri: true }),
    ...(toneMapped?.length && {
      toneMapped: toneMapped.map((name) => folder + "Formats/" + name),
    }),
    model: files.model && {
      ...files.model,
      materials: files.model.materials.map((item) => ({
        ...item,
        path: item.dependency
          ? inputs + item.path
          : set
            ? folder + "Textures/" + item.path
            : folder + "Materials/" + item.quality + "/" + item.path,
      })),
    },
    formats: files.formats.map(
      (name) =>
        folder +
        (set && (usdLayer(name) || substanceFormat(name))
          ? setFile(set, name)
          : "Formats/" + name),
    ),
    previews: files.previews.map((name) => folder + "Previews/" + name),
    licenseFile: files.licenseFile && folder + "License/" + files.licenseFile,
    learning: files.learning && {
      lessons: files.learning.lessons.map((path) => folder + "Lessons/" + path),
      resources: files.learning.resources.map(
        (path) => folder + "Resources/" + path,
      ),
    },
  };
}

export function companions(files: AssetFiles) {
  const paths = [...files.formats, ...files.previews];
  if (files.licenseFile) paths.push(files.licenseFile);
  for (const material of files.model?.materials ?? [])
    paths.push(material.path);
  for (const path of learningItems(files.learning)) paths.push(path);
  return paths;
}

export function assetFolder(name: string) {
  return name.replace(/\.[^./]+$/, "");
}

export interface SavedLicense {
  asset: string;
  name: string;
  license: string;
}

export const manifestHeader = "x-hoard-manifest-size";
// A project can carry tens of thousands of relative content paths.
export const manifestLimit = (name: string) =>
  unrealProject(name) ? 16 * 1024 * 1024 : 128 * 1024;

// The JSON prefix describes each following file in order. Blob parts keep
// the original files on disk, including models too large for an ArrayBuffer.
export function importBody(
  credits: import("./assetDetails").Credits,
  primary: ImportFile,
  formats: (ImportFile | { file: ImportFile; name: string })[],
  previews: File[],
  licenseFile?: File | SavedLicense,
  model?: ModelUpload,
  unreal: UnrealFile[] = [],
  learning?: LearningUpload,
  hdri?: true,
  toneMapped?: string[],
) {
  const files: AssetFiles = {
    formats: formats.map((file) => file.name),
    previews: previews.map((file) => file.name),
    licenseFile: licenseFile?.name,
    learning: learningNames(learning),
    hdri,
    toneMapped,
    model: model && {
      ...model,
      materials: model.materials.map(materialMetadata),
    },
  };
  const parts = [
    primary,
    ...formats.map((item) => ("file" in item ? item.file : item)),
    ...previews,
  ];
  // A reused license is resolved on the server. The source asset is only
  // part of the request, never part of the portable metadata.
  const licenseFrom =
    licenseFile && "asset" in licenseFile ? licenseFile.asset : undefined;
  if (licenseFile instanceof File) parts.push(licenseFile);
  if (model) parts.push(...model.materials.map((item) => item.file));
  for (const item of learningItems(learning)) parts.push(item.file);
  for (const item of unreal) parts.push(item.file);
  const downloads = parts.map((item) =>
    "inboxToken" in item ? item.inboxToken : null,
  );
  const manifest = new Blob([
    JSON.stringify({
      ...credits,
      files,
      licenseFrom,
      unreal: unreal.length ? unreal.map((item) => item.path) : undefined,
      downloads: downloads.some(Boolean) ? downloads : undefined,
      sizes: parts.map((file, index) => (downloads[index] ? 0 : file.size)),
    }),
  ]);
  if (manifest.size > manifestLimit(primary.name))
    throw new Error("Too many filenames for one asset.");
  const uploads = parts.filter((part): part is File => !("inboxToken" in part));
  return { body: new Blob([manifest, ...uploads]), size: manifest.size };
}
