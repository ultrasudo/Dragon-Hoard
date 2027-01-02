import { DataUtils } from "three";
import { exrStrips } from "./exrStrips";
import { radianceStrips } from "./radianceStrips";
import { TIFFLoader } from "three/addons/loaders/TIFFLoader.js";
import { rasterFormat } from "./formats";
import { hdriPixelLimit, hdriPreviewLimit } from "./limits";
import { readTextureSize, type TextureSize } from "./textureSize";

export async function hdriDimensions(name: string, file: Blob) {
  if (!file.size || file.size > hdriPreviewLimit) return;
  const size = await readTextureSize(
    name,
    async (limit, offset) =>
      new Uint8Array(await file.slice(offset, offset + limit).arrayBuffer()),
  );
  if (
    size &&
    Math.max(size.width, size.height) <= 16384 &&
    size.width * size.height <= hdriPixelLimit
  )
    return size;
}

// Keep scene-linear values until after downsampling. The lookup also drops
// negative and non-finite EXR samples before they can contaminate a whole tile.
const half = new Float32Array(65536);
for (let i = 0; i < 0x7c00; i++) half[i] = DataUtils.fromHalfFloat(i);

function display(value: number) {
  const linear = value / (1 + value);
  return (
    255 *
    (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055)
  );
}

async function* strips(name: string, file: Blob, size: TextureSize) {
  switch (rasterFormat(name)) {
    case "EXR":
      yield* exrStrips(file, size);
      return;
    case "HDR":
      yield* radianceStrips(file, size);
      return;
    case "TIFF":
      yield new TIFFLoader().parse(await file.arrayBuffer());
      return;
    default:
      throw new Error("Unsupported HDRI format");
  }
}

/** Decode one bounded, upright preview. Never change the source pixels. */
export async function hdriImage(
  name: string,
  file: Blob,
  dimensions?: TextureSize,
  mode: "hdri" | "displacement" = "hdri",
) {
  const size = dimensions ?? (await hdriDimensions(name, file));
  if (!size) throw new Error("Unsupported HDRI size");
  const edge = mode === "displacement" ? 420 : 1600;
  const scale = Math.min(1, edge / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const rgba = new Uint8ClampedArray(width * height * 4);
  // A display pixel may span several strips. Only the unfinished row of
  // linear sums must survive between decodes.
  const sums = new Float64Array(width * 3);
  const edges = Array.from({ length: width + 1 }, (_, x) =>
    Math.floor((x * size.width) / width),
  );
  let row = 0,
    top = 0,
    y = 0;
  for await (const decoded of strips(name, file, size)) {
    const { data } = decoded;
    if (
      !data ||
      !decoded.height ||
      decoded.width !== size.width ||
      row + decoded.height > size.height ||
      data.length !== size.width * decoded.height * 4
    )
      throw new Error("Invalid HDRI");
    const hdr = data instanceof Uint16Array;
    for (let line = 0; line < decoded.height; line++) {
      // EXRLoader returns scanlines in GPU order, with the bottom row first.
      const sy = decoded.flipY ? line : decoded.height - line - 1;
      let p = sy * size.width * 4;
      for (let x = 0; x < width; x++) {
        for (let col = edges[x]; col < edges[x + 1]; col++, p += 4) {
          sums[x * 3] += hdr ? half[data[p]] : data[p];
          sums[x * 3 + 1] += hdr ? half[data[p + 1]] : data[p + 1];
          sums[x * 3 + 2] += hdr ? half[data[p + 2]] : data[p + 2];
        }
      }
      row++;
      if (row !== Math.floor(((y + 1) * size.height) / height)) continue;
      for (let x = 0; x < width; x++) {
        const count = (edges[x + 1] - edges[x]) * (row - top);
        const index = (y * width + x) * 4;
        if (mode === "displacement") {
          // Height is a scalar. Neither display exposure nor gamma belongs here.
          const height = sums[x * 3] / count;
          rgba.fill(hdr ? height * 255 : height, index, index + 3);
        } else {
          for (let channel = 0; channel < 3; channel++) {
            const value = sums[x * 3 + channel] / count;
            rgba[index + channel] = hdr ? display(value) : value;
          }
        }
        rgba[index + 3] = 255;
      }
      sums.fill(0);
      top = row;
      y++;
    }
  }
  if (row !== size.height) throw new Error("Incomplete HDRI");
  return { width, height, rgba, size };
}
