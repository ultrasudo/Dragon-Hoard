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
export const generatedDirectory = (name: string) =>
  /^(Intermediate|Saved|DerivedDataCache)$/i.test(name);
const projectFolders =
  /^(Content|Config|Source|Build|Binaries|Plugins|Platforms|Resources|Shaders|Extras|Documentation|Localization|Restricted|ThirdParty)$/i;
export function projectMember(path: string) {
  const parts = path.split("/");
  return (
    parts.length > 1 &&
    projectFolders.test(parts[0]) &&
    !parts.some(
      (part) =>
        part.startsWith(".") ||
        generatedDirectory(part) ||
        /^(?:@eaDir|#recycle)$/i.test(part),
    ) &&
    !unrealProject(path) &&
    !/\.dragon-hoard\.json$/i.test(path)
  );
}

export function unrealMember(primary: string, path: string) {
  return unrealProject(primary)
    ? projectMember(path)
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
    for (
      let slash = path.lastIndexOf("/");
      slash >= 0;
      slash = path.lastIndexOf("/", slash - 1)
    ) {
      const root = path.slice(0, slash + 1);
      if (projects.has(root))
        return projectMember(path.slice(root.length)) && projects.get(root);
    }
    return projectMember(path) && projects.get("");
  }

  return entries.filter((entry) => {
    const project = projectFor(entry.path);
    const owner =
      project ||
      (unrealPayload(entry.name) && packages.get(packageKey(entry.path)));
    if (!owner) return true;
    const files = (owner.unrealFiles ??= []);
    files.push(entry.path);
    if (project && entry.cover && !files.includes(entry.cover))
      files.push(entry.cover);
    return false;
  });
}
