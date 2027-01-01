import type { ServerResponse } from "node:http";
import { open, lstat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { mediaType } from "./formats";
import { mediaRange } from "./byteRange";
import type { Library } from "./library";

export async function sendMedia(
  res: ServerResponse,
  library: Library,
  path: string,
  download: boolean,
  signal: AbortSignal,
) {
  const source = await library.mediaSource(path);
  const type = mediaType(path);
  if (download || type === "application/octet-stream")
    res.setHeader(
      "Content-Disposition",
      "attachment; filename*=UTF-8''" +
        encodeURIComponent(path.split("/").pop()!),
    );
  res.setHeader("Content-Type", type);
  if (typeof source !== "string") {
    const { size } = await source.stat(path, signal);
    const range = mediaRange(res, size);
    if (!range) return;
    const stream = await source.open(
      path,
      signal,
      res.statusCode === 206 ? range : undefined,
    );
    await pipeline(stream, res, { signal });
    return;
  }
  return sendLocalFile(res, source);
}

export async function sendLocalFile(res: ServerResponse, source: string) {
  if (!(await lstat(source)).isFile()) throw new Error("Not a file");
  const handle = await open(source);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Not a file");
    const range = mediaRange(res, stat.size);
    if (!range) return;
    await pipeline(
      handle.createReadStream({ ...range, autoClose: false }),
      res,
    );
  } finally {
    await handle.close();
  }
}
