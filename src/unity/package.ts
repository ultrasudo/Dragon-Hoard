import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { entries, type ReadEntry } from "tar/core";
import { PackageCover } from "./cover";
import { UnityIndex, UnityError, maxExpanded, memberPath } from "./manifest";
export { UnityError, type UnityManifest, type UnityItem } from "./manifest";

export type Member = "asset" | "asset.meta";
type Visit = (guid: string, part: Member, entry: ReadEntry) => Promise<void>;

const png = Buffer.from("89504e470d0a1a0a", "hex");

function previewImage(data: Buffer) {
  if (
    data.length < 33 ||
    !data.subarray(0, 8).equals(png) ||
    data.toString("latin1", 12, 16) !== "IHDR"
  )
    return false;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  return width > 0 && height > 0 && width <= 2048 && height <= 2048;
}

// Count all expanded bytes, including tar padding and extended headers.
// Never let archive names choose a filesystem destination.
async function* bounded(source: AsyncIterable<Buffer>) {
  let size = 0;
  for await (const chunk of source) {
    if (!size && chunk[0] === 0x1f)
      throw new UnityError("Unexpected nested compression.");
    size += chunk.length;
    if (size > maxExpanded)
      throw new UnityError("Package exceeds 16 GiB when unpacked.", 413);
    yield chunk;
  }
}

async function walkArchive(
  file: string,
  signal: AbortSignal,
  consume: (entry: ReadEntry) => Promise<void>,
) {
  let members = 0;
  await pipeline(
    createReadStream(file),
    createGunzip(),
    async (source) => {
      // A tar reader can finish at the end marker, before gunzip has checked
      // the trailer. Keep ownership of the input and drain it below.
      const input = bounded(source);
      const chunks = {
        [Symbol.asyncIterator]: () => ({ next: () => input.next() }),
      };
      for await (const entry of entries(chunks, {
        strict: true,
        maxMetaEntrySize: 16 * 1024,
      })) {
        signal.throwIfAborted();
        if (++members > 250000)
          throw new UnityError("Too many archive entries.", 413);
        if (entry.type === "Directory") continue;
        if (entry.type !== "File" && entry.type !== "OldFile")
          throw new UnityError(
            "Links and special files are not supported in Unity packages.",
          );
        await consume(entry);
      }
      while (!(await input.next()).done) signal.throwIfAborted();
    },
    { signal },
  );
}

// Unity writes each asset, its original pathname and optional sidecars under
// a GUID. Their order varies. Read artwork only during inspection.
export async function readPackage(
  file: string,
  signal: AbortSignal,
  visit?: Visit,
) {
  const cover = visit ? undefined : new PackageCover(file, signal);
  const index = new UnityIndex();
  const previews = new Map<string, Buffer>();
  let budget = 16 * 1024 ** 2;
  await walkArchive(file, signal, async (entry) => {
    const match = memberPath.exec(entry.path);
    if (!match) {
      await cover?.root(entry);
      return;
    }
    const { guid, part, item } = index.add(match);
    if (part === "pathname") {
      if (entry.size > 4096)
        throw new UnityError("Package path limit exceeded.", 413);
      index.pathname(item, await entry.bytes());
    } else if (part === "asset" || part === "asset.meta") {
      if (part === "asset") {
        item.size = entry.size;
        item.folder = false;
      } else item.meta = true;
      await visit?.(guid, part, entry);
    } else if (
      !visit &&
      entry.size <= Math.min(budget, 1024 ** 2) &&
      previews.size < 512
    ) {
      const image = Buffer.from((await entry.bytes()).buffer);
      if (previewImage(image)) {
        budget -= image.length;
        previews.set(guid, image);
        item.preview = true;
      }
    }
  });

  const list = index.finish();
  if (cover) {
    // Unity can write asset bytes before the pathname that identifies them
    // as artwork. Only revisit the archive for named covers lacking a preview.
    const missing = await cover.project(list, previews);
    if (missing.size) {
      await walkArchive(file, signal, async (entry) => {
        const match = memberPath.exec(entry.path);
        if (match?.[2] !== "asset") return;
        const priority = missing.get(match[1].toLowerCase());
        if (priority !== undefined) await cover.consider(priority, entry);
      });
    }
  }
  return { items: list, previews, cover: cover?.thumbnail };
}
