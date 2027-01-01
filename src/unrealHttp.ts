import { open } from "node:fs/promises";
import { buffer } from "node:stream/consumers";
import type { Catalog } from "./catalog";
import type { Library } from "./library";
import { pageSize } from "./limits";
import { unrealPackage, unrealProject } from "./unreal";
import { readUnrealType } from "./unrealType";

// Resolve the local copy first. A remote inspection requests only the
// small ranges chosen by the package parser and never creates a local copy.
export async function inspectUnreal(
  library: Library,
  path: string,
  signal: AbortSignal,
) {
  if (!unrealPackage(path)) throw new Error("Expected an Unreal package.");
  const source = await library.mediaSource(path);
  if (typeof source !== "string") {
    const { size } = await source.stat(path, signal);
    return readUnrealType(path, async (start, length) => {
      signal.throwIfAborted();
      if (start >= size) throw new RangeError();
      const end = Math.min(size, start + length) - 1;
      return buffer(
        await source.open(path, signal, { start, end, requireSeek: true }),
      );
    });
  }
  const file = await open(source);
  try {
    return await readUnrealType(path, async (start, length) => {
      signal.throwIfAborted();
      const data = Buffer.alloc(length);
      const { bytesRead } = await file.read(data, 0, length, start);
      return data.subarray(0, bytesRead);
    });
  } finally {
    await file.close();
  }
}

export async function projectPackages(
  library: Library,
  catalog: Catalog,
  path: string,
  params: URLSearchParams,
) {
  if (!unrealProject(path)) throw new Error("Expected an Unreal project.");
  const { entries } = await catalog.scan(library);
  const entry = entries.find((item) => item.path === path);
  if (!entry) throw new Error("Unknown project.");
  const query = params.get("q")?.trim().toLowerCase();
  const offset = Number(params.get("offset"));
  if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError();
  const files = (entry.unrealFiles ?? []).filter(
    (item) =>
      unrealPackage(item) && (!query || item.toLowerCase().includes(query)),
  );
  return {
    matched: files.length,
    paths: files.slice(offset, offset + pageSize),
  };
}
