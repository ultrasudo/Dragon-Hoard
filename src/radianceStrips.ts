import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import type { TextureSize } from "./textureSize";

// Locate a complete Radiance scanline without expanding the four RLE planes.
// Each packet consumes at most two bytes per sample, even for one-byte runs.
function nextRow(bytes: Uint8Array, offset: number, width: number) {
  if (
    bytes[offset] !== 2 ||
    bytes[offset + 1] !== 2 ||
    bytes[offset + 2] * 256 + bytes[offset + 3] !== width
  )
    throw new Error("Invalid HDR scanline");
  offset += 4;
  let left = width * 4;
  while (left > 0) {
    const count = bytes[offset++];
    if (!count) throw new Error("Incomplete HDR scanline");
    left -= count > 128 ? count - 128 : count;
    offset += count > 128 ? 1 : count;
  }
  if (left || offset > bytes.length) throw new Error("Invalid HDR run");
  return offset;
}

export async function* radianceStrips(
  file: Blob,
  { width, height }: TextureSize,
) {
  const loader = new HDRLoader();
  const header = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
  const text = new TextDecoder("latin1").decode(header);
  const match = /^-Y\s+(\d+)\s+\+X\s+(\d+)[ \t]*\r?\n/m.exec(text);
  if (
    !match ||
    !/^FORMAT=32-bit_rle_rgbe\s*$/m.test(text.slice(0, match.index))
  )
    throw new Error("Invalid HDR header");
  let offset = match.index + match[0].length;
  const rle =
    width >= 8 &&
    header[offset] === 2 &&
    header[offset + 1] === 2 &&
    !(header[offset + 2] & 128);
  const maxRow = width * 8 + 4;
  let bytes = new Uint8Array();
  let start = 0;
  for (let y = 0; y < height;) {
    if (start + maxRow > bytes.length && offset + bytes.length < file.size) {
      offset += start;
      bytes = new Uint8Array(
        await file.slice(offset, offset + 8 * 1024 ** 2).arrayBuffer(),
      );
      start = 0;
    }
    let end = start;
    let rows = 0;
    do {
      end = rle ? nextRow(bytes, end, width) : end + 4 * width;
      if (end > bytes.length) throw new Error("Incomplete HDR data");
      rows++;
    } while (
      rows < 128 &&
      y + rows < height &&
      (offset + bytes.length === file.size || end + maxRow <= bytes.length)
    );
    const prefix = new TextEncoder().encode(
      `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${rows} +X ${width}\n`,
    );
    const strip = new Uint8Array(prefix.length + end - start);
    strip.set(prefix);
    strip.set(bytes.subarray(start, end), prefix.length);
    yield loader.parse(strip.buffer);
    start = end;
    y += rows;
  }
}
