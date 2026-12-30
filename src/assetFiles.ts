import { previewTypes } from "./artwork";
import { mediaType } from "./formats";
import { maxPreviews } from "./limits";

// Only basenames are stored in JSON. A moved folder stays self-contained.
export interface AssetFiles {
  formats: string[];
  previews: string[];
  licenseFile?: string;
}
export function checkFiles(
  value: AssetFiles,
  valid: (name: string) => boolean,
) {
  function names(list: string[]) {
    if (
      !Array.isArray(list) ||
      list.some((name) => typeof name !== "string" || !valid(name))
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
  names(value.formats);
  names(value.previews);
  if (value.licenseFile !== undefined) names([value.licenseFile]);
  if (
    value.previews.length > maxPreviews ||
    value.previews.some((name) => !previewTypes.includes(mediaType(name)))
  )
    throw new Error(
      "Choose up to " + maxPreviews + " PNG, JPEG, WebP, MP4 or WebM previews.",
    );
  if (
    Object.keys(value).some(
      (key) => !["formats", "previews", "licenseFile"].includes(key),
    )
  )
    throw new Error("Unknown attachment type.");
}

export function assetPaths(primary: string, files: AssetFiles): AssetFiles {
  const folder = primary.slice(0, primary.lastIndexOf("/") + 1);
  return {
    formats: files.formats.map((name) => folder + "Formats/" + name),
    previews: files.previews.map((name) => folder + "Previews/" + name),
    licenseFile: files.licenseFile && folder + "License/" + files.licenseFile,
  };
}

export function companions(files: AssetFiles) {
  const paths = [...files.formats, ...files.previews];
  if (files.licenseFile) paths.push(files.licenseFile);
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
export const maxManifestBytes = 128 * 1024;

// The JSON prefix describes each following file in order. Blob parts keep
// the original files on disk, including models too large for an ArrayBuffer.
export function importBody(
  credits: import("./assetDetails").Credits,
  primary: File,
  formats: File[],
  previews: File[],
  licenseFile?: File | SavedLicense,
) {
  const files: AssetFiles = {
    formats: formats.map((file) => file.name),
    previews: previews.map((file) => file.name),
    licenseFile: licenseFile?.name,
  };
  const parts = [primary, ...formats, ...previews];
  // A reused license is copied on the server. The source asset is only
  // part of the request, never part of the portable metadata.
  const licenseFrom =
    licenseFile && "asset" in licenseFile ? licenseFile.asset : undefined;
  if (licenseFile instanceof File) parts.push(licenseFile);
  const manifest = new Blob([
    JSON.stringify({
      ...credits,
      files,
      licenseFrom,
      sizes: parts.map((file) => file.size),
    }),
  ]);
  if (manifest.size > maxManifestBytes)
    throw new Error("Too many filenames for one asset.");
  return { body: new Blob([manifest, ...parts]), size: manifest.size };
}
