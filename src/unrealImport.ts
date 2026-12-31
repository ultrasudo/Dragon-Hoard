import { checkRelativePaths } from "./relativePaths";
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
  const members = checkRelativePaths(paths, valid);
  if (members.some((path) => !unrealMember(primary, path)))
    throw new Error("Choose a project folder or matching Unreal companions.");
  return members;
}
