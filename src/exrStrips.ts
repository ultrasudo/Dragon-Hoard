import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { exrAttributes, type TextureSize } from "./textureSize";

// OpenEXR stores independently compressed groups of scanlines. Give the
// existing decoder one strip at a time so a 16K file never needs a second,
// gigabyte-sized half-float pixel buffer alongside the encoded file.
const blockLines = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256];

export async function* exrStrips(file: Blob, { height }: TextureSize) {
  const loader = new EXRLoader();
  const header = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const view = new DataView(header.buffer);
  if (view.getUint32(0) !== 0x762f3101) throw new Error("Invalid EXR");
  // Tiled, deep and multipart files have different chunk tables.
  if (header[5] & 0x1a) {
    if (file.size > 256 * 1024 ** 2) throw new Error("Unsupported EXR layout");
    yield loader.parse(await file.arrayBuffer());
    return;
  }
  let end = 0,
    window = 0,
    lines = 0;
  for (const { name, type, offset, length } of exrAttributes(header, view)) {
    if (name === "dataWindow") {
      if (window || type !== "box2i" || length !== 16)
        throw new Error("Invalid EXR window");
      window = offset;
    }
    if (name === "compression" && length === 1)
      lines = blockLines[header[offset]];
    end = offset + length + 1;
  }
  if (!lines || !window || end > header.length || header[end - 1] !== 0)
    throw new Error("Incomplete EXR header");

  const yMin = view.getInt32(window + 4, true);
  const blocks = Math.ceil(height / lines);
  const start = end + blocks * 8;
  const table = new DataView(await file.slice(end, start).arrayBuffer());
  // The table is in image order even for decreasing-Y files.
  const offsets = Array.from({ length: blocks }, (_, i) =>
    Number(table.getBigUint64(i * 8, true)),
  );
  const reverse = offsets[0] > offsets[blocks - 1];
  const edges = reverse ? [file.size, ...offsets] : [...offsets, file.size];
  for (let i = 0; i < blocks; i++) {
    if (
      offsets[i] < start ||
      (reverse ? edges[i] <= edges[i + 1] : edges[i] >= edges[i + 1])
    )
      throw new Error("Invalid EXR scanline offsets");
  }

  const step = Math.max(1, 128 / lines);
  for (let first = 0; first < blocks; first += step) {
    const last = Math.min(first + step, blocks);
    const from = offsets[reverse ? last - 1 : first];
    const to = edges[reverse ? first : last];
    if (to - from > 80 * 1024 ** 2) throw new Error("Oversized EXR strip");
    const prefix = end + (last - first) * 8;
    const strip = new Uint8Array(prefix + to - from);
    strip.set(header.subarray(0, end));
    const local = new DataView(strip.buffer);
    local.setInt32(window + 4, yMin + first * lines, true);
    local.setInt32(
      window + 12,
      yMin + Math.min(height, last * lines) - 1,
      true,
    );
    strip.set(new Uint8Array(await file.slice(from, to).arrayBuffer()), prefix);
    for (let i = first; i < last; i++) {
      const chunk = prefix + offsets[i] - from;
      const length = Math.abs(edges[i + 1] - edges[i]);
      if (
        local.getInt32(chunk, true) !== yMin + i * lines ||
        local.getUint32(chunk + 4, true) + 8 !== length
      )
        throw new Error("Invalid EXR scanline block");
      local.setBigUint64(end + (i - first) * 8, BigInt(chunk), true);
    }
    yield loader.parse(strip.buffer);
  }
}
