import type { TextureDrop } from "./textureDrop";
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
import { compareTextures } from "./materialImport";
import {
  groupUpload,
  materialGroups,
  type MaterialGroup,
} from "./substanceImport";

// Read large texture maps in bounded chunks, including over plain HTTP
// where the browser does not expose Web Crypto.
async function fileDigest(file: File, signal: AbortSignal) {
  const hash = sha256.create();
  for await (const chunk of file.stream()) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  return bytesToHex(hash.digest());
}

const key = (path: string) => path.normalize().toLowerCase();
const conflict = (message: string) => ({ kind: "conflict" as const, message });

function mapKey(item: Material, materialSet?: string) {
  if (item.dependency) return "input/" + key(item.path);
  return "map/" + (materialSet ? "" : item.quality + "/") + key(item.path);
}

export async function planReimport(
  group: MaterialGroup,
  stored: StoredMaterial,
  signal: AbortSignal,
) {
  const { path, files, version, hashes } = stored;
  const model = files.model;
  const { project, rows } = group;
  const textureOnly = !project;
  if (
    !model ||
    Boolean(model.primaryMap) !== textureOnly ||
    model.materialSet !== project?.materialSet
  )
    return conflict("A different material uses this name. Choose a new name.");

  const existing = assetPaths(path, files);
  const primary = path.split("/").pop()!;
  const originals = new Map<string, string>();
  // A standalone color map can move from first to second in the incoming
  // list when a higher resolution is added. Match both positions alike.
  if (model.primaryMap)
    originals.set(mapKey({ ...model.primaryMap, path: primary }), path);
  else originals.set("format/" + key(primary), path);
  files.formats.forEach((name, i) =>
    originals.set("format/" + key(name), existing.formats[i]),
  );
  files.previews.forEach((name, i) =>
    originals.set("preview/" + key(name), existing.previews[i]),
  );
  model.materials.forEach((item, i) =>
    originals.set(
      mapKey(item, model.materialSet),
      existing.model!.materials[i].path,
    ),
  );

  const formats: File[] = [];
  const previews: File[] = [];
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
  const variants = formats.map((f) => suggestVariant(f.name));
  for (const file of group.formats ?? []) {
    const match = await compare("format/" + key(file.name), file);
    if (match === "changed") return changed(file.name);
    if (match === "new") formats.push(file);
  }
  for (const file of group.previews ?? []) {
    const match = await compare("preview/" + key(file.name), file);
    if (match === "changed")
      return conflict(
        file.name +
          " already exists as a different preview. Rename it or remove it from this import.",
      );
    if (match === "new") previews.push(file);
  }
  for (const item of [...(project?.dependencies ?? []), ...rows]) {
    const match = await compare(mapKey(item, model.materialSet), item.file);
    if (match === "changed") return changed(item.path);
    if (match === "new") materials.push(item);
  }
  if (!formats.length && !materials.length && !previews.length)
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
        variants: [...model.variants, ...variants],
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
    previews,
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
      headers: {
        "X-Hoard-Library": library,
        ...(group.previews?.length ? { "X-Hoard-Compare-Previews": "1" } : {}),
      },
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

export async function sameFile(
  a: File | undefined,
  b: File,
  signal: AbortSignal,
) {
  if (!a || a.size !== b.size) return false;
  return (
    a === b || (await fileDigest(a, signal)) === (await fileDigest(b, signal))
  );
}

type Project = NonNullable<MaterialGroup["project"]>;
function projectFiles(project: Project) {
  return new Map([
    [project.primary.name, project.primary] as const,
    ...project.formats.map((file) => [file.name, file] as const),
    ...project.dependencies.map(({ path, file }) => [path, file] as const),
  ]);
}

// Keep distinct releases separate if their graphs, formats or inputs differ.
async function sameProject(a: Project, b: Project, signal: AbortSignal) {
  if (a.materialSet !== b.materialSet || a.primary.name !== b.primary.name)
    return false;
  const old = projectFiles(a);
  const incoming = projectFiles(b);
  if (old.size !== incoming.size) return false;
  for (const [path, file] of incoming)
    if (!(await sameFile(old.get(path), file, signal))) return false;
  return true;
}

export async function addMaterialDrop(
  previous: MaterialGroup[],
  input: TextureDrop,
  signal: AbortSignal,
) {
  // A folder and its contents can arrive together. Resolve repeated paths
  // before following any links so graph inputs stay attached to the source.
  let duplicates = 0;
  const files: File[] = [];
  const paths = new Map<string, File>();
  for (const file of input.files) {
    const path = key(input.paths.get(file) ?? file.name);
    if (await sameFile(paths.get(path), file, signal)) {
      duplicates++;
      continue;
    }
    files.push(file);
    paths.set(path, file);
  }
  const result = await materialGroups({ ...input, files }, signal);
  const groups = previous.map((group) => ({ ...group, rows: [...group.rows] }));
  for (const added of result.groups) {
    let target = groups.find(
      (g) => key(g.name.trim()) === key(added.name.trim()),
    );
    if (target?.project && added.project) {
      if (await sameProject(target.project, added.project, signal))
        duplicates += projectFiles(added.project).size;
      else target = undefined;
    }
    if (!target) {
      target = { name: added.name, rows: [] };
      groups.push(target);
    }
    target.project ??= added.project;
    const set = target.project?.materialSet;
    const maps = new Map(
      target.rows.map((row) => [mapKey(row, set), row.file]),
    );
    for (const row of added.rows) {
      const id = mapKey(row, set);
      if (await sameFile(maps.get(id), row.file, signal)) duplicates++;
      else {
        target.rows.push(row);
        maps.set(id, row.file);
      }
    }
  }
  for (const group of groups) group.rows.sort(compareTextures);
  const unassigned: File[] = [];
  for (const file of result.extras) {
    if (groups.length !== 1) {
      unassigned.push(file);
      continue;
    }
    const [group] = groups;
    const formats = group.formats ?? [];
    const existing = formats.find((f) => key(f.name) === key(file.name));
    if (await sameFile(existing, file, signal)) duplicates++;
    else group.formats = [...formats, file];
  }
  return { groups, duplicates, skipped: result.skipped, unassigned };
}
