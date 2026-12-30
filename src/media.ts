import type { ServerResponse } from "node:http";
import { open, lstat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { mediaType } from "./formats";
import { mediaRange } from "./byteRange";

export async function sendFile(
  res: ServerResponse,
  file: string,
  download: boolean,
) {
  if (!(await lstat(file)).isFile()) throw new Error("Not a file");
  const handle = await open(file);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error("Not a file");
    const size = stat.size;
    const type = mediaType(file);
    if (download || type === "application/octet-stream")
      res.setHeader(
        "Content-Disposition",
        "attachment; filename*=UTF-8''" +
          encodeURIComponent(file.split(/[\\/]/).pop()!),
      );
    res.setHeader("Content-Type", type);
    const range = mediaRange(res, size);
    if (!range) return;
    await pipeline(
      handle.createReadStream({ ...range, autoClose: false }),
      res,
    );
  } finally {
    await handle.close();
  }
}
