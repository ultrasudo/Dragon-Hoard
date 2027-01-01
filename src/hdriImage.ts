import { DataUtils } from "three";
import { EXRLoader } from "three/addons/loaders/EXRLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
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
  if (size && size.width * size.height <= hdriPixelLimit) return size;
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

/** Decode one bounded, upright display copy. Never change the source pixels. */
export async function hdriImage(
  name: string,
  file: Blob,
  dimensions?: TextureSize,
) {
  const size = dimensions ?? (await hdriDimensions(name, file));
  if (!size) throw new Error("Unsupported HDRI size");
  const format = rasterFormat(name);
  const loader =
    format === "EXR"
      ? new EXRLoader()
      : format === "HDR"
        ? new HDRLoader()
        : format === "TIFF"
          ? new TIFFLoader()
          : undefined;
  const decoded = loader?.parse(await file.arrayBuffer());
  const data = decoded?.data;
  if (
    !data ||
    decoded.width !== size.width ||
    decoded.height !== size.height ||
    data.length !== size.width * size.height * 4
  )
    throw new Error("Invalid HDRI");

  const scale = Math.min(1, 1600 / Math.max(size.width, size.height));
  const width = Math.max(1, Math.round(size.width * scale));
  const height = Math.max(1, Math.round(size.height * scale));
  const rgba = new Uint8ClampedArray(width * height * 4);
  // TIFFLoader supplies display bytes. The two HDR loaders supply half floats.
  const hdr = data instanceof Uint16Array;
  for (let y = 0; y < height; y++) {
    const top = Math.floor((y * size.height) / height);
    const bottom = Math.floor(((y + 1) * size.height) / height);
    for (let x = 0; x < width; x++) {
      const left = Math.floor((x * size.width) / width);
      const right = Math.floor(((x + 1) * size.width) / width);
      let r = 0,
        g = 0,
        b = 0;
      for (let row = top; row < bottom; row++) {
        // EXRLoader returns scanlines in GPU order, with the bottom row first.
        const sy = decoded.flipY ? row : size.height - 1 - row;
        let p = (sy * size.width + left) * 4;
        for (let col = left; col < right; col++, p += 4) {
          r += hdr ? half[data[p]] : data[p];
          g += hdr ? half[data[p + 1]] : data[p + 1];
          b += hdr ? half[data[p + 2]] : data[p + 2];
        }
      }
      const count = (right - left) * (bottom - top);
      const index = (y * width + x) * 4;
      rgba[index] = hdr ? display(r / count) : r / count;
      rgba[index + 1] = hdr ? display(g / count) : g / count;
      rgba[index + 2] = hdr ? display(b / count) : b / count;
      rgba[index + 3] = 255;
    }
  }
  return { width, height, rgba, size };
}
