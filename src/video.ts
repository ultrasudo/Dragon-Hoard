import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import { videoTypes } from "./artwork";
import { mediaType } from "./formats";

// Reject wrong containers before storing anything large. Codec support is
// determined by the browser when the viewer opens the clip.
export function checkHeader(bytes: Buffer, type: string) {
  if (
    type === "video/mp4" &&
    bytes.length >= 16 &&
    bytes.toString("latin1", 4, 8) === "ftyp"
  )
    return;
  if (
    type === "video/webm" &&
    bytes.length >= 8 &&
    bytes.readUInt32BE(0) === 0x1a45dfa3 &&
    bytes.subarray(0, 4096).includes("webm")
  )
    return;
  throw new Error("Invalid video header");
}

export function videoId(type: string) {
  if (!videoTypes.includes(type)) throw new Error("Unsupported video type");
  return "video-" + randomUUID() + "." + type.slice("video/".length);
}

export async function checkVideoFile(file: string, type: string) {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4096));
    checkHeader(buffer.subarray(0, bytesRead), type);
  } finally {
    await handle.close();
  }
}

// Fixed-size parts let SQLite serve a seek without loading the entire clip.
// An upload has a private owner until the last part is committed.
const partSize = 1024 * 1024;

export async function writeVideo(
  db: DatabaseSync,
  id: string,
  body: AsyncIterable<Buffer>,
  size: number,
  signal: AbortSignal,
) {
  const insert = db.prepare(
    "INSERT INTO preview_video_chunks(preview,part,data) VALUES(?,?,?)",
  );
  const block = Buffer.allocUnsafe(Math.min(partSize, size));
  let part = 0;
  let used = 0;
  let received = 0;
  for await (const chunk of body) {
    signal.throwIfAborted();
    received += chunk.length;
    if (received > size) throw new Error("Invalid upload size");
    let offset = 0;
    while (offset < chunk.length) {
      const copied = chunk.copy(block, used, offset);
      offset += copied;
      used += copied;
      if (used === block.length) {
        if (!part) checkHeader(block, mediaType(id));
        insert.run(id, part++, block);
        used = 0;
      }
    }
  }
  signal.throwIfAborted();
  if (received !== size) throw new Error("Incomplete upload");
  if (used) insert.run(id, part, block.subarray(0, used));
}

export function* videoParts(
  db: DatabaseSync,
  id: string,
  start: number,
  end: number,
) {
  const read = db.prepare(
    "SELECT data FROM preview_video_chunks WHERE preview=? AND part=?",
  );
  for (
    let part = Math.floor(start / partSize);
    part <= Math.floor(end / partSize);
    part++
  ) {
    const data = read.get(id, part)?.data;
    if (!(data instanceof Uint8Array))
      throw new Error("Preview no longer available");
    const offset = part * partSize;
    yield data.subarray(Math.max(0, start - offset), end - offset + 1);
  }
}
