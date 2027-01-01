import { rasterFormat } from "./formats";

export type TextureSource = File | FileSystemDirectoryEntry;

// Browser drag data is accessible only during the drop event. Keep the
// directory handles and read their contents later, inside the review dialog.
export function droppedFiles(drop: DataTransfer): TextureSource[] {
  const items = Array.from(drop.items).filter((item) => item.kind === "file");
  const entries = items.map((item) => item.webkitGetAsEntry?.());
  if (!entries.some((entry) => entry?.isDirectory))
    return Array.from(drop.files);
  return items
    .map((item, i) =>
      entries[i]?.isDirectory
        ? (entries[i] as FileSystemDirectoryEntry)
        : item.getAsFile()!,
    )
    .filter(Boolean);
}

export async function readTextureDrop(
  sources: TextureSource[],
  signal: AbortSignal,
) {
  const files: File[] = [];
  const paths = new Map<File, string>();
  let skipped = 0;
  async function visit(folder: FileSystemDirectoryEntry) {
    const reader = folder.createReader();
    // Chromium returns large directories in batches.
    while (true) {
      signal.throwIfAborted();
      const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (!entries.length) return;
      for (const entry of entries) {
        signal.throwIfAborted();
        if (entry.name.startsWith(".") || entry.name === "@eaDir") continue;
        if (entry.isDirectory) await visit(entry as FileSystemDirectoryEntry);
        else if (entry.isFile && rasterFormat(entry.name)) {
          const file = await new Promise<File>((resolve, reject) =>
            (entry as FileSystemFileEntry).file(resolve, reject),
          );
          files.push(file);
          paths.set(file, entry.fullPath.slice(1));
        } else skipped++;
      }
    }
  }
  for (const source of sources) {
    if (source instanceof File) files.push(source);
    else await visit(source);
  }
  if (!files.length)
    throw new Error("No supported texture images in the selected folders.");
  return { files, paths, skipped };
}
