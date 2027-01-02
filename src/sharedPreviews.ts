import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  open,
  readdir,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import { crc32 } from "node:zlib";
import type { Library } from "./library";
import type { BlendFrame } from "./previews";
import { renderPattern, viewPattern } from "./artwork";
import { materialQualities } from "./modelFiles";
import { withAssetLock } from "./sidecar";
import { publishFile } from "./fileStorage";

// Owned files use the complete filename, so Rock.blend and Rock.obj never
// borrow each other's previews. Artist-supplied Rock.preview.png is separate.
function renderPath(path: string, quality: string) {
  if (quality && !materialQualities.some((q) => q === quality))
    throw new Error("Unknown render quality");
  return path + ".dragon-hoard-render-" + (quality || "Default") + ".png";
}

const limit = 5 * 1024 * 1024 + 16384;
const signature = Buffer.from("89504e470d0a1a0a", "hex");
const tag = "iTXtDragonHoard\0\0\0\0\0";

// A standard PNG text chunk keeps the texture report and pixels together.
// Only replace an existing file if we recognize our own metadata.
function encode(frame: BlendFrame) {
  const { missing, names, quality } = frame;
  const report = Buffer.from(
    tag + JSON.stringify({ missing, names, quality }),
    "utf8",
  );
  const chunk = Buffer.alloc(report.length + 8);
  chunk.writeUInt32BE(report.length - 4);
  report.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(report), report.length + 4);
  const bytes = frame.image;
  if (
    report.length > 16347 ||
    bytes.length < 45 ||
    bytes.length + chunk.length > limit
  )
    throw new Error("Invalid frame");
  return Buffer.concat([bytes.subarray(0, 33), chunk, bytes.subarray(33)]);
}

function hasRenderHeader(bytes: Buffer) {
  return (
    bytes.subarray(0, 8).equals(signature) &&
    bytes.toString("ascii", 12, 16) === "IHDR" &&
    bytes.toString("latin1", 37, 37 + tag.length) === tag
  );
}

function decode(bytes: Buffer, quality: string): BlendFrame {
  const end = 41 + bytes.readUInt32BE(33);
  if (
    !hasRenderHeader(bytes) ||
    end > 16384 ||
    crc32(bytes.subarray(37, end)) !== bytes.readUInt32BE(end) ||
    bytes.toString("ascii", bytes.length - 8, bytes.length - 4) !== "IEND"
  )
    throw new Error("Unrecognized render");
  const data = JSON.parse(bytes.toString("utf8", 37 + tag.length, end));
  if (
    data.quality !== quality ||
    !Number.isSafeInteger(data.missing) ||
    data.missing < 0 ||
    !Array.isArray(data.names) ||
    data.names.length > 4 ||
    !data.names.every(
      (name: unknown) => typeof name === "string" && name.length <= 512,
    )
  )
    throw new Error("Invalid render report");
  const image = Buffer.concat([bytes.subarray(0, 33), bytes.subarray(end + 4)]);
  return { image, quality, missing: data.missing, names: data.names };
}

async function readLocal(path: string, part: "image" | "header" = "image") {
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const { size } = await handle.stat();
    if (size > limit && part === "image")
      throw new Error("Invalid render size");
    const bytes = Buffer.alloc(
      part === "header" ? Math.min(size, 37 + tag.length) : size,
    );
    const { bytesRead } = await handle.read(bytes);
    if (bytesRead !== bytes.length) throw new Error("Incomplete render");
    return bytes;
  } finally {
    await handle.close();
  }
}

// The gallery keeps one render cover and may predate a newly saved view.
// Recheck just the owners' directories when building the deletion inventory.
export async function sharedPreviewFiles(
  library: Library,
  owners: ReadonlySet<string>,
) {
  const folders = new Set([...owners].map((path) => posix.dirname(path)));
  const paths: string[] = [];
  for (const folder of folders) {
    const parent = folder === "." ? "" : folder;
    const children = await library
      .resolve(parent)
      .then((dir) => readdir(dir, { withFileTypes: true }))
      .catch((error) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
    for (const child of children) {
      if (!child.isFile()) continue;
      const path = parent ? parent + "/" + child.name : child.name;
      const view = viewPattern.exec(path);
      if (view && owners.has(view[1])) paths.push(path);
      const render = renderPattern.exec(path);
      if (!render || !owners.has(render[1])) continue;
      // Do not move an artist's PNG merely because its filename matches.
      // Read only the signature and the start of our metadata chunk.
      const header = await readLocal(await library.assertFile(path), "header");
      if (hasRenderHeader(header)) paths.push(path);
    }
  }
  return paths.sort();
}

async function read(
  library: Library,
  path: string,
  quality: string,
  signal: AbortSignal,
) {
  const bytes = library.synology
    ? await library.synology.previewBytes(path, limit, signal)
    : await readLocal(await library.assertFile(path));
  return decode(bytes, quality);
}

export async function sharedRender(
  library: Library,
  path: string,
  quality: string,
  signal: AbortSignal,
) {
  const parent = posix.dirname(path) === "." ? "" : posix.dirname(path);
  const siblings = library.synology
    ? await library.synology.children(parent, signal)
    : await readdir(dirname(await library.assertFile(path)), {
        withFileTypes: true,
      });
  const candidates = new Set(
    siblings.filter((item) => item.isFile()).map((item) => item.name),
  );
  const alternatives = [];
  for (const q of ["", ...materialQualities]) {
    const file = renderPath(path, q);
    if (!candidates.has(posix.basename(file))) continue;
    if (q === quality) return read(library, file, q, signal);
    const info = library.synology
      ? await library.synology.stat(file, signal)
      : await lstat(await library.assertFile(file));
    alternatives.push({ file, q, time: info.mtimeMs });
  }
  const last = alternatives.sort((a, b) => b.time - a.time)[0];
  if (last) return read(library, last.file, last.q, signal);
}

async function publish(
  library: Library,
  path: string,
  target: string,
  data: Uint8Array,
  signal: AbortSignal,
  replaceQuality?: string,
) {
  await library.checkOriginal(path, signal);
  const validate = async () => {
    if (replaceQuality === undefined) throw new Error("Preview already exists");
    await read(library, target, replaceQuality, signal);
  };
  if (library.synology) {
    const folder = posix.dirname(target);
    const children = await library.synology.children(
      folder === "." ? "" : folder,
      signal,
    );
    const exists = children.some(
      (item) => item.name === posix.basename(target),
    );
    if (exists) await validate();
    await library.synology.writePreview(target, data, exists, signal);
    return;
  }
  const original = await library.assertFile(path);
  await withAssetLock(original, async () => {
    const folder = dirname(original);
    const dest = join(folder, basename(target));
    const temp = join(folder, ".hoard-" + randomUUID() + ".tmp");
    try {
      await writeFile(temp, data, { flag: "wx", signal });
      const current = await lstat(dest).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      if (current) {
        if (!current.isFile()) throw new Error("Preview path unavailable");
        await validate();
        await rename(temp, dest);
      } else await publishFile(temp, dest);
    } finally {
      await unlink(temp).catch(() => {});
    }
  });
}

export async function shareRender(
  library: Library,
  path: string,
  frame: BlendFrame,
  refresh: boolean,
  signal: AbortSignal,
) {
  await publish(
    library,
    path,
    renderPath(path, frame.quality),
    encode(frame),
    signal,
    refresh ? frame.quality : undefined,
  );
}

export async function shareView(
  library: Library,
  path: string,
  data: Uint8Array,
  signal: AbortSignal,
) {
  const target = path + ".dragon-hoard-view-" + randomUUID() + ".webp";
  await publish(library, path, target, data, signal);
  return target;
}
