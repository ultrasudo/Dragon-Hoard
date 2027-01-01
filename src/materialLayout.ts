import { substanceFormat } from "./formats";

// A set is portable independently of the release directory that contained it.
// Keep both authoring files two levels below the root for ../../Textures links.
export const usdLayer = (path: string) => /\.usd[ac]?$/i.test(path);

export function materialBranch(path: string) {
  const match = /^(.*\/)?(Materials|Substances)\/([^/]+)\/([^/]+)$/i.exec(path);
  if (!match) return;
  const [, prefix, branch, set, file] = match;
  if (
    branch.toLowerCase() === "materials"
      ? !usdLayer(file)
      : !substanceFormat(file)
  )
    return;
  return { root: prefix ?? "", set };
}

export function textureBranch(path: string) {
  const match = /^(.*\/)?Textures\/(.+)$/i.exec(path);
  if (match) return { root: match[1] ?? "", path: match[2] };
}

export function setFile(set: string, name: string) {
  return (
    (substanceFormat(name) ? "Substances/" : "Materials/") + set + "/" + name
  );
}

export function materialRoot(primary: string, set?: string) {
  const folder = primary.slice(0, primary.lastIndexOf("/") + 1);
  if (!set) return folder;
  const expected = setFile(set, primary.slice(folder.length));
  if (primary === expected || primary.endsWith("/" + expected))
    return primary.slice(0, -expected.length);
  return folder;
}
