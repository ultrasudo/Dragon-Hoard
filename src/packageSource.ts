import { imageSize } from "image-size";
import type { ImportFile } from "./inboxFiles";

// File picker and drag/drop use browser File APIs exclusively. Downloads
// already on the mounted drive are read with their short-lived inbox token.
export function packageSource(
  file: ImportFile,
  library: string,
  signal: AbortSignal,
) {
  async function request(range?: string) {
    if (!("inboxToken" in file)) throw new Error();
    const headers = new Headers({ "X-Hoard-Library": library });
    if (range) headers.set("Range", range);
    const res = await fetch(
      "/api/inbox-preview?" + new URLSearchParams({ token: file.inboxToken }),
      { signal, headers },
    );
    if (!res.ok || (range && res.status !== 206))
      throw new Error("Download unavailable.");
    return res;
  }
  return {
    name: file.name,
    async stream() {
      signal.throwIfAborted();
      return file instanceof File ? file.stream() : (await request()).body!;
    },
    async read(start: number, length: number) {
      signal.throwIfAborted();
      const part =
        file instanceof File
          ? file.slice(start, start + length)
          : await request("bytes=" + start + "-" + (start + length - 1));
      return new Uint8Array(await part.arrayBuffer());
    },
  };
}

export function embeddedImage(data: Uint8Array, edge = 2048) {
  try {
    const { type, width, height } = imageSize(data);
    if (
      !width ||
      !height ||
      width > edge ||
      height > edge ||
      !["png", "jpg", "webp"].includes(type ?? "")
    )
      return;
    return new Blob([Uint8Array.from(data)], {
      type: type === "jpg" ? "image/jpeg" : "image/" + type,
    });
  } catch {
    // A bad embedded image does not make the package unusable.
  }
}
