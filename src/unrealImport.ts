import type { ImportFile } from "./inboxFiles";
import { generatedPath, unrealMember, unrealProject } from "./unreal";

export interface UnrealFile {
  file: ImportFile;
  path: string;
}

export function selectProject(files: File[]) {
  const descriptors = files.filter(
    (file) =>
      unrealProject(file.name) &&
      !generatedPath(file.webkitRelativePath) &&
      !file.webkitRelativePath.split("/").some((part) => part.startsWith(".")),
  );
  if (descriptors.length !== 1)
    throw new Error("Choose a folder containing exactly one .uproject file.");
  const primary = descriptors[0];
  const root = primary.webkitRelativePath.slice(0, -primary.name.length);
  const members: UnrealFile[] = [];
  for (const file of files) {
    if (file === primary || !file.webkitRelativePath.startsWith(root)) continue;
    const path = file.webkitRelativePath.slice(root.length);
    if (unrealMember(primary.name, path)) members.push({ file, path });
  }
  return { primary, members, skipped: files.length - members.length - 1 };
}

// Only the upload manifest needs the paths. The folder structure remains
// authoritative when files are added, renamed or moved on the share.
export function checkUnrealPaths(
  primary: string,
  paths: unknown,
  valid: (part: string) => boolean,
): string[] {
  if (!Array.isArray(paths)) throw new Error("Invalid Unreal file list.");
  const used = new Set<string>();
  const folders = new Set<string>();
  for (const path of paths) {
    if (
      typeof path !== "string" ||
      path.length > 4096 ||
      !unrealMember(primary, path)
    )
      throw new Error("Choose a project folder or matching Unreal companions.");
    const parts = path.split("/");
    let key = "";
    for (const [i, part] of parts.entries()) {
      if (!valid(part)) throw new Error("Invalid project path.");
      key += "/" + part.normalize().toLowerCase();
      if (used.has(key)) throw new Error("Duplicate project path.");
      if (i < parts.length - 1) folders.add(key);
    }
    if (folders.has(key)) throw new Error("Conflicting Unreal project paths.");
    used.add(key);
  }
  return paths;
}
