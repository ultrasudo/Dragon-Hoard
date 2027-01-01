import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { assetPaths } from "./assetFiles";
import { editBody, type StoredMaterial } from "./fileEdits";
import { substanceFormat } from "./formats";
import {
  materialMetadata,
  suggestVariant,
  type Material,
  type MaterialInput,
} from "./modelFiles";
import { groupUpload, type MaterialGroup } from "./substanceImport";

// Read large texture maps in bounded chunks, including over plain HTTP
// where the browser does not expose Web Crypto.
export async function fileDigest(file: File, signal: AbortSignal) {
  const hash = sha256.create();
  for await (const chunk of file.stream()) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  return bytesToHex(hash.digest());
}

const key = (path: string) => path.normalize().toLowerCase();
const conflict = (message: string) => ({ kind: "conflict" as const, message });

export async function planReimport(
  group: MaterialGroup,
  stored: StoredMaterial,
  signal: AbortSignal,
) {
  const { path, files, version, hashes } = stored;
  const model = files.model;
  const { project, rows } = group;
  if (
    !model ||
    Boolean(model.primaryMap) === Boolean(project) ||
    model.materialSet !== project?.materialSet
  )
    return conflict("A different material uses this name. Choose a new name.");

  const existing = assetPaths(path, files);
  const primary = path.split("/").pop()!;
  const originals = new Map<string, string>();
  // A standalone color map can move from first to second in the incoming
  // list when a higher resolution is added. Match both positions alike.
  function mapKey(item: Material) {
    if (item.dependency) return "input/" + key(item.path);
    return (
      "map/" + (model?.materialSet ? "" : item.quality + "/") + key(item.path)
    );
  }
  if (model.primaryMap)
    originals.set(mapKey({ ...model.primaryMap, path: primary }), path);
  else originals.set("format/" + key(primary), path);
  files.formats.forEach((name, i) =>
    originals.set("format/" + key(name), existing.formats[i]),
  );
  model.materials.forEach((item, i) =>
    originals.set(mapKey(item), existing.model!.materials[i].path),
  );

  const formats: File[] = [];
  const materials: MaterialInput<File>[] = [];
  let duplicates = 0;
  async function compare(id: string, file: File) {
    const original = originals.get(id);
    if (!original) return "new";
    if ((await fileDigest(file, signal)) !== hashes[original]) return "changed";
    duplicates++;
    return "duplicate";
  }
  const changed = (file: string) =>
    conflict(
      file +
        " has different contents. Use Edit files & textures to replace it, or rename the material.",
    );
  if (project) {
    const { destination } = groupUpload(group);
    for (const file of [project.primary, ...project.formats]) {
      const name = file === project.primary ? destination : file.name;
      const match = await compare("format/" + key(name), file);
      if (match === "changed") return changed(name);
      if (match === "new") formats.push(file);
    }
  }
  for (const item of [...(project?.dependencies ?? []), ...rows]) {
    const match = await compare(mapKey(item), item.file);
    if (match === "changed") return changed(item.path);
    if (match === "new") materials.push(item);
  }
  if (!formats.length && !materials.length)
    return { kind: "unchanged" as const, duplicates };
  if (!duplicates)
    return conflict(
      "No files match this material. Choose a new name or add files in Edit files & textures.",
    );
  if (!version)
    return conflict("Mount the network drive to add files to this material.");
  if (!substanceFormat(primary) && materials.some((m) => m.dependency))
    return conflict("This card needs a Substance source to add dependencies.");

  const bundle = editBody(
    version,
    {
      formats: [...files.formats, ...formats.map((f) => f.name)],
      licenseFile: files.licenseFile,
      model: {
        ...model,
        variants: [
          ...model.variants,
          ...formats.map((f) => suggestVariant(f.name)),
        ],
        materials: [...model.materials, ...materials.map(materialMetadata)],
      },
    },
    [
      { path },
      ...existing.formats.map((path) => ({ path })),
      ...formats,
      ...(existing.licenseFile ? [{ path: existing.licenseFile }] : []),
      ...existing.model!.materials,
      ...materials.map((m) => m.file),
    ],
  );
  return {
    kind: "append" as const,
    duplicates,
    bundle,
    url: "/api/asset-files?" + new URLSearchParams({ path, action: "save" }),
    path,
  };
}

export async function checkMaterial(
  group: MaterialGroup,
  library: string,
  signal: AbortSignal,
) {
  const response = await fetch(
    "/api/material-check?" + new URLSearchParams({ folder: group.name.trim() }),
    {
      signal,
      headers: { "X-Hoard-Library": library },
    },
  );
  if (!response.ok) {
    const message = (await response.text()) || "Could not check this material.";
    if (response.status === 409 || response.status === 400)
      return conflict(message);
    throw new Error(message);
  }
  const stored: StoredMaterial | null = await response.json();
  return stored
    ? planReimport(group, stored, signal)
    : { kind: "new" as const, duplicates: 0 };
}
