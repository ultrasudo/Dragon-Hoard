// Validate a complete tree before writing anything, including collisions
// on case-insensitive shares and files that would also have to be folders.
export function checkRelativePaths(
  paths: unknown,
  valid: (part: string) => boolean,
): string[] {
  if (!Array.isArray(paths)) throw new Error("Invalid file list.");
  const used = new Set<string>();
  const folders = new Set<string>();
  for (const path of paths) {
    if (typeof path !== "string" || path.length > 4096)
      throw new Error("Invalid path.");
    const parts = path.split("/");
    let key = "";
    for (const [i, part] of parts.entries()) {
      if (!valid(part)) throw new Error("Invalid folder or filename.");
      key += "/" + part.normalize().toLowerCase();
      if (used.has(key)) throw new Error("Duplicate file path.");
      if (i < parts.length - 1) folders.add(key);
    }
    if (folders.has(key)) throw new Error("File and folder paths conflict.");
    used.add(key);
  }
  return paths;
}
