import type { Catalog } from "./catalog";
import type { Library } from "./library";
import { CopyError } from "./offlineFiles";

export type Transfer =
  | { kind: "asset" | "free"; path: string }
  | { kind: "pack"; pack: string }
  | { kind: "all" | "sync" };

export interface Progress {
  path: string;
  index: number;
  count: number;
  done: number;
  total: number;
}

export async function transfer(
  catalog: Catalog,
  library: Library,
  action: Transfer,
  signal: AbortSignal,
  progress: (value: Progress) => void,
) {
  const drive = library.drive;
  if (!drive || !(await drive.check()))
    throw new CopyError("Reconnect the network drive first.");
  const { entries } = await catalog.scan(library);
  let paths: string[];
  switch (action.kind) {
    case "free":
    case "asset": {
      if (!entries.some((entry) => entry.path === action.path))
        throw new CopyError("Unknown asset.");
      paths = [action.path];
      break;
    }
    case "sync":
      paths = [...drive.copies.paths()];
      break;
    case "all":
      paths = entries.map((entry) => entry.path);
      break;
    case "pack": {
      if (!action.pack || !catalog.packs.has(library.id, action.pack))
        throw new CopyError("Unknown pack.");
      const index = catalog.packs.index(library.id);
      paths = entries
        .filter((entry) => index.include(entry)?.id === action.pack)
        .map((entry) => entry.path);
      break;
    }
    default:
      throw new CopyError("Unknown transfer.");
  }
  let failed = 0;
  let error = "";
  for (const [index, path] of paths.entries()) {
    signal.throwIfAborted();
    let last = 0;
    function report(done: number, total: number) {
      if (Date.now() - last < 120) return;
      last = Date.now();
      progress({ path, index, count: paths.length, done, total });
    }
    report(0, 0);
    try {
      // Even releasing a copy requires the original to still exist.
      const file = await library.assertFile(path);
      if (action.kind === "free") await drive.copies.free(path, signal);
      else await drive.copies.keep(path, file, signal, report);
    } catch (cause) {
      signal.throwIfAborted();
      if ((cause as NodeJS.ErrnoException).code === "ENOSPC")
        throw new CopyError("Local disk full. Completed copies were kept.");
      failed++;
      if (!error)
        error =
          path +
          " — " +
          (cause instanceof CopyError
            ? cause.message
            : "Check the original and local folder permissions.");
    }
  }
  if (failed)
    throw new CopyError(
      (failed > 1 ? failed + " files skipped. " : "") + error,
    );
  return paths.length;
}
