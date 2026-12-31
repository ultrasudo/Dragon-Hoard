import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { readTextureSize } from "./textureSize";

// As with a browser File, only read the header and any required TIFF directory.
export function storedTextureSize(path: string, size: number) {
  return readTextureSize(path, async (limit, offset) => {
    const handle = await open(
      path,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      const header = Buffer.alloc(Math.min(limit, size));
      const { bytesRead } = await handle.read(header, { position: offset });
      return header.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  });
}
