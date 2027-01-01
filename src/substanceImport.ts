import { extension, rasterFormat, substanceFormat } from "./formats";
import { materialBranch, textureBranch, usdLayer } from "./materialLayout";
import { identifyMap } from "./materialMaps";
import { assetFolder } from "./assetFiles";
import {
  materialUpload,
  sortTextures,
  type TextureRow,
} from "./materialImport";
import {
  suggestVariant,
  type MaterialInput,
  type ModelUpload,
} from "./modelFiles";
import type { TextureDrop } from "./textureDrop";

interface MaterialProject {
  materialSet?: string;
  primary: File;
  formats: File[];
  dependencies: MaterialInput<File>[];
  required: string[];
}
export interface MaterialGroup {
  name: string;
  rows: TextureRow[];
  project?: MaterialProject;
  formats?: File[];
  previews?: File[];
}
export function dependency(file: File, path: string): MaterialInput<File> {
  return { file, path, dependency: true, quality: "Shared" };
}

const key = (path: string) => path.normalize().toLowerCase();
const folder = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const packageName = (name: string) =>
  key(assetFolder(name).replace(/[_. -](uv|triplanar|planar)$/i, ""));
const inputs =
  /(?:^|\/)(?:[^/]+[_. -])?(?:dependencies|deps|inputs|resources|linked)(?:\/)/i;

// Read only filename hints in the XML. Never open a referenced location,
// expand XML entities, run a graph or attempt to unpack an opaque archive.
export async function references(file: File) {
  const text = await file.slice(0, 16 * 1024 * 1024).text();
  const paths = new Set<string>();
  for (const match of text.matchAll(
    /<(?:filename|filepath|resourcepath)\b[^<>]*?\bv\s*=\s*(?:"([^"]+)"|'([^']+)')/gi,
  )) {
    let path = (match[1] ?? match[2])
      .replaceAll("&amp;", "&")
      .replaceAll("\\", "/");
    if (/^(?:sbs|pkg):\/\//i.test(path)) continue;
    try {
      path = decodeURIComponent(path);
    } catch {
      /* A literal percent in a filename. */
    }
    // Designer uses ?himself for the containing package. Filter it before
    // a nested graph's directory can turn it into a fake dependency path.
    if (/(?:^|[\\/])\?himself$/i.test(path)) continue;
    paths.add(path);
  }
  return [...paths];
}

// Only paths beneath the main graph can travel with its folder. Nested
// dependencies may use ../ to reach another file inside that same folder.
function resolveLink(from: string, ref: string) {
  if (ref.startsWith("/") || ref.includes(":") || ref.includes("\\")) return;
  const parts = folder(from).split("/").filter(Boolean);
  for (const part of ref.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.pop()) return;
    } else parts.push(part);
  }
  return parts.join("/");
}

// Match the same paths as the folder importer. Absolute links and links
// outside the project cannot be fixed by attaching another file here.
export function dependencyStatus(
  required: string[],
  items: { path: string }[],
) {
  const seen = new Set(items.map((item) => key(item.path)));
  const missing: string[] = [];
  const external: string[] = [];
  for (const ref of required) {
    const path = resolveLink("", ref);
    const id = key(path || ref);
    if (seen.has(id)) continue;
    seen.add(id);
    if (path) missing.push(path);
    else external.push(ref);
  }
  return { missing, external };
}

async function projectsFor({ files, paths }: TextureDrop, signal: AbortSignal) {
  const pathOf = (file: File) => paths.get(file) ?? file.name;
  const byPath = new Map<string, File>();
  const packages = files.filter(
    (file) => substanceFormat(file.name) || materialBranch(pathOf(file)),
  );
  if (!packages.length) return [];
  for (const file of files) {
    const path = key(pathOf(file));
    if (byPath.has(path))
      throw new Error("Duplicate path in the drop · " + pathOf(file));
    byPath.set(path, file);
  }
  // A loose file may be a flattened dependency. Restore the graph's path
  // when its exact name is present and the original subfolder was not dropped.
  const locate = (path: string) =>
    byPath.get(key(path)) ?? byPath.get(key(path.split("/").pop()!));
  const links = new Map<File, string[]>();
  const linked = new Set<File>();
  for (const file of packages) {
    signal.throwIfAborted();
    if (extension(file.name) !== "sbs") continue;
    const refs = await references(file);
    links.set(file, refs);
    for (const ref of refs) {
      const path = resolveLink(file.name, ref);
      const found = path && locate(folder(pathOf(file)) + path);
      if (found && found !== file) linked.add(found);
    }
  }
  const roots = packages.filter(
    (file) => !linked.has(file) && !inputs.test(pathOf(file)),
  );
  if (!roots.length)
    roots.push(...packages.filter((file) => !linked.has(file)));
  if (!roots.length) roots.push(packages[0]);
  const byName = new Map<string, File[]>();
  for (const file of roots) {
    const path = pathOf(file);
    const branch = materialBranch(path);
    const id = branch
      ? JSON.stringify([key(branch.root), key(branch.set)])
      : key(folder(path)) + packageName(file.name);
    const group = byName.get(id) ?? [];
    group.push(file);
    byName.set(id, group);
  }
  // Assign a conventional inputs folder only to its closest project. When
  // graphs share a directory, require a matching prefix or an explicit link.
  const projects = [...byName.values()].map((versions) => {
    const primary =
      versions.find((file) => extension(file.name) === "sbs") ??
      versions.find((file) => substanceFormat(file.name)) ??
      versions[0];
    return {
      primary,
      root: folder(pathOf(primary)),
      versions,
      stem: packageName(primary.name),
      extras: [] as File[],
    };
  });
  for (const file of files) {
    const path = pathOf(file);
    if (!inputs.test(path) || roots.includes(file)) continue;
    const candidates = projects.filter(
      (p) =>
        !usdLayer(p.primary.name) &&
        path.startsWith(p.root) &&
        inputs.test(path.slice(p.root.length)),
    );
    const depth = Math.max(...candidates.map((p) => p.root.length));
    const closest = candidates.filter((p) => p.root.length === depth);
    const owner =
      closest.length === 1
        ? closest[0]
        : closest.find((p) => {
            const relative = key(path.slice(p.root.length));
            return (
              relative.startsWith(p.stem) &&
              /[_. \/-]/.test(relative.charAt(p.stem.length))
            );
          });
    owner?.extras.push(file);
  }
  return projects.map(({ primary, versions, root, extras }) => {
    const branch = materialBranch(pathOf(primary));
    const required = new Set<string>();
    const dependencies = new Map<string, MaterialInput<File>>();
    const queue = versions.map((file) => ({ file, path: file.name }));
    function attach(file: File, path: string) {
      if (versions.includes(file) || dependencies.has(key(path))) return;
      dependencies.set(key(path), dependency(file, path));
      if (links.has(file)) queue.push({ file, path });
    }
    for (const file of extras) attach(file, pathOf(file).slice(root.length));
    // A linked graph may itself reference other graphs, including a cycle.
    const visited = new Set<File>();
    for (const { file, path } of queue) {
      if (visited.has(file)) continue;
      visited.add(file);
      for (const ref of links.get(file) ?? []) {
        const relative = resolveLink(path, ref);
        const found = relative && locate(root + relative);
        if (found && versions.includes(found)) continue;
        required.add(relative || ref);
        if (relative && found) attach(found, relative);
      }
    }
    const project: MaterialProject = {
      materialSet: branch?.set,
      primary,
      formats: versions.filter((f) => f !== primary),
      dependencies: [...dependencies.values()],
      required: [...required],
    };
    return {
      root,
      branch,
      project,
      name: assetFolder(primary.name),
      rows: [] as TextureRow[],
    };
  });
}

// Textures are shared by the whole release. Match the longest complete
// name before a separator, so Trim and Trim_Metal never share a card.
function matchSetTexture(
  sets: ReadonlyMap<string, MaterialGroup>,
  path: string,
  file: string,
) {
  const texture = textureBranch(path);
  if (!texture) return;
  const stem = assetFolder(file);
  const boundaries = [...stem.matchAll(/[_. -]+/g)].map((m) => m.index);
  for (const end of [stem.length, ...boundaries.reverse()]) {
    const group = sets.get(key(texture.root + stem.slice(0, end)));
    if (group) {
      const map =
        end === stem.length ? "Base color" : identifyMap(file.slice(end)).map;
      return { group, map, path: texture.path };
    }
  }
}

export async function materialGroups(input: TextureDrop, signal: AbortSignal) {
  const projects = await projectsFor(input, signal);
  const groups: MaterialGroup[] = [...projects];
  const taken = new Set(
    projects.flatMap(({ project: p }) => [
      p.primary,
      ...p.formats,
      ...p.dependencies.map((d) => d.file),
    ]),
  );
  const remaining = input.files.filter((file) => !taken.has(file));
  const maps = remaining.filter((file) => rasterFormat(file.name));
  // Only attach explicitly dropped files. Unrelated documents inside scanned
  // directories are still skipped, after resolving all Substance dependencies.
  const extras = remaining.filter(
    (file) => !input.paths.has(file) && !rasterFormat(file.name),
  );
  const rows = await sortTextures(maps, signal, input.paths);
  const byName = new Map<string, MaterialGroup>();
  const sets = new Map<string, MaterialGroup>();
  for (const group of projects) {
    if (group.branch) {
      const { root, set } = group.branch;
      sets.set(key(root + set), group);
      sets.set(key(root + group.name), group);
    }
  }
  for (const row of rows) {
    const name = key(row.group);
    const path = input.paths.get(row.file) ?? row.file.name;
    const match = matchSetTexture(sets, path, row.file.name);
    if (match) {
      const { group, map, path: relative } = match;
      group.rows.push({ ...row, path: relative, map, group: group.name });
      continue;
    }
    const candidates = projects.filter((p) => path.startsWith(p.root));
    const owner =
      candidates.find(
        ({ project }) =>
          name === packageName(project.primary.name) ||
          name === key(assetFolder(project.primary.name)),
      ) ??
      (candidates.length === 1 &&
      (name === "material" ||
        name === key(candidates[0].root.split("/").at(-2) ?? ""))
        ? candidates[0]
        : undefined);
    let group = owner ?? byName.get(name);
    if (!group) {
      group = { name: row.group, rows: [] };
      byName.set(name, group);
      groups.push(group);
    }
    group.rows.push(row);
  }
  for (const { project, rows } of projects) {
    if (!project.materialSet) continue;
    const links = new Set(rows.map((row) => key("../../Textures/" + row.path)));
    project.required = project.required.filter((ref) => !links.has(key(ref)));
  }
  return {
    groups,
    extras,
    skipped: input.skipped + remaining.length - maps.length - extras.length,
  };
}

export function groupUpload({
  name,
  rows,
  project,
  formats: extra = [],
}: MaterialGroup): {
  primary: File;
  destination: string;
  formats: File[];
  model: ModelUpload;
} {
  if (!project) {
    const { primary, model } = materialUpload(name.trim(), rows);
    return { primary, destination: primary.name, formats: extra, model };
  }
  const { primary, formats, dependencies } = project;
  const destination =
    name.trim() + primary.name.slice(primary.name.lastIndexOf("."));
  return {
    primary,
    destination,
    formats: [...formats, ...extra],
    model: {
      ...(project.materialSet && { materialSet: project.materialSet }),
      variants: [
        suggestVariant(destination),
        ...formats.map((f) => suggestVariant(f.name)),
      ],
      materials: [...dependencies, ...rows],
    },
  };
}
