import { materialBranch } from "./materialLayout";
import { rasterFormat, substanceFormat } from "./formats";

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

export async function readDroppedFiles(
  sources: TextureSource[],
  signal: AbortSignal,
) {
  const files: File[] = [];
  const paths = new Map<File, string>();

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
        else if (entry.isFile) {
          const file = await new Promise<File>((resolve, reject) =>
            (entry as FileSystemFileEntry).file(resolve, reject),
          );
          files.push(file);
          paths.set(file, entry.fullPath.slice(1));
        }
      }
    }
  }
  for (const source of sources) {
    if (source instanceof File) {
      const path = source.webkitRelativePath;
      if (
        path
          ?.split("/")
          .some((part) => part.startsWith(".") || part === "@eaDir")
      )
        continue;
      files.push(source);
      if (path) paths.set(source, path);
    } else await visit(source);
  }
  return { files, paths };
}

export type TextureDrop = Awaited<ReturnType<typeof readTextureDrop>>;

export async function readTextureDrop(
  sources: TextureSource[],
  signal: AbortSignal,
) {
  const { files, paths } = await readDroppedFiles(sources, signal);
  // Keep the whole drop until links from any Substance graphs are resolved.
  const selected = files.some(
    (file) =>
      substanceFormat(file.name) || materialBranch(paths.get(file) ?? ""),
  )
    ? files
    : files.filter((file) => !paths.has(file) || rasterFormat(file.name));
  if (!selected.length)
    throw new Error(
      "No supported texture images or material files in the selected folders.",
    );
  return { files: selected, paths, skipped: files.length - selected.length };
}
