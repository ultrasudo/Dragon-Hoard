import type { Entry } from "./library";

// A package may have its export table and bulk payloads split across files.
export const unrealPackage = (name: string) => /\.(uasset|umap)$/i.test(name);
export const unrealProject = (name: string) => /\.uproject$/i.test(name);
export const unrealPayload = (name: string) =>
  /\.(uexp|(?:[mo]\.)?ubulk|uptnl)$/i.test(name);

function packageKey(path: string) {
  return path.replace(/\.(uasset|umap|uexp|(?:[mo]\.)?ubulk|uptnl)$/i, "");
}

export function packageMember(primary: string, path: string) {
  return (
    unrealPackage(primary) &&
    unrealPayload(path) &&
    packageKey(primary) === packageKey(path)
  );
}

// Only claim known project trees. An unrelated file beside a .uproject
// must stay visible, even when the descriptor is at the library root.
// Project and plugin build caches are disposable. A folder with the
// same name inside Content can hold real assets.
export function generatedPath(path: string) {
  for (const part of path.split("/")) {
    if (/^Content$/i.test(part)) return false;
    if (/^(Intermediate|Saved|DerivedDataCache)$/i.test(part)) return true;
  }
  return false;
}

function projectImage(primary: string, path: string) {
  return path === primary.replace(/\.uproject$/i, ".png");
}
const projectFolders =
  /^(Content|Config|Source|Build|Binaries|Plugins|Platforms|Resources|Shaders|Extras|Documentation|Localization|Restricted|ThirdParty)$/i;
export function projectMember(path: string) {
  const parts = path.split("/");
  return (
    parts.length > 1 &&
    projectFolders.test(parts[0]) &&
    !generatedPath(path) &&
    !parts.some(
      (part) => part.startsWith(".") || /^(?:@eaDir|#recycle)$/i.test(part),
    ) &&
    !unrealProject(path) &&
    !/\.dragon-hoard\.json$/i.test(path)
  );
}

export function unrealMember(primary: string, path: string) {
  return unrealProject(primary)
    ? projectMember(path) || projectImage(primary, path)
    : packageMember(primary, path);
}

export function unrealSummary(paths: string[]) {
  let assets = 0,
    maps = 0;
  for (const path of paths) {
    if (/\.uasset$/i.test(path)) assets++;
    if (/\.umap$/i.test(path)) maps++;
  }
  return { files: paths.length + 1, assets, maps };
}

// Rebuild membership on each scan, including for projects placed on the
// share outside Dragon Hoard. Ambiguous owners leave their contents visible.
export function groupUnreal(entries: Entry[]) {
  const projects = new Map<string, Entry | null>();
  const packages = new Map<string, Entry | null>();
  for (const entry of entries) {
    if (unrealProject(entry.name)) {
      const root = entry.path.slice(0, -entry.name.length);
      projects.set(root, projects.has(root) ? null : entry);
    } else if (unrealPackage(entry.name)) {
      const key = packageKey(entry.path);
      packages.set(key, packages.has(key) ? null : entry);
    }
  }
  if (!projects.size && !packages.size) return entries;

  function projectFor(path: string) {
    if (!projects.size || unrealProject(path)) return;
    let root = path.slice(0, path.lastIndexOf("/") + 1);
    while (root && !projects.has(root)) {
      root = root.slice(0, root.lastIndexOf("/", root.length - 2) + 1);
    }
    const project = projects.get(root);
    if (project && unrealMember(project.name, path.slice(root.length)))
      return project;
  }

  return entries.filter((entry) => {
    const project = projectFor(entry.path);
    const owner =
      project ||
      (unrealPayload(entry.name) && packages.get(packageKey(entry.path)));
    if (!owner) return true;
    if (project && projectImage(project.path, entry.path))
      project.cover ??= entry.path;
    const files = (owner.unrealFiles ??= []);
    files.push(entry.path);
    if (project && entry.cover && !files.includes(entry.cover))
      files.push(entry.cover);
    return false;
  });
}
