import { imageSize } from "image-size";
import { assetKind } from "./formats";
import { canBeHdri, suggestHdri } from "./hdri";
import {
  materialQuality,
  type MaterialInput,
  type MaterialQuality,
} from "./modelFiles";

export interface TextureSize {
  width: number;
  height: number;
}

// OpenEXR stores the inclusive bounds of its pixels in a named attribute.
// Skip other attributes by length, including any embedded binary data.
export function* exrAttributes(bytes: Uint8Array, view: DataView) {
  const decoder = new TextDecoder();
  let offset = 8;
  function field() {
    const end = bytes.indexOf(0, offset);
    if (end < 0) throw new Error("Incomplete EXR attribute");
    const value = decoder.decode(bytes.subarray(offset, end));
    offset = end + 1;
    return value;
  }
  while (bytes[offset]) {
    const name = field();
    const type = field();
    const length = view.getUint32(offset, true);
    offset += 4;
    if (offset + length > bytes.length)
      throw new Error("Incomplete EXR header");
    yield { name, type, length, offset };
    offset += length;
  }
}

function exrSize(bytes: Uint8Array, view: DataView) {
  for (const { name, type, length, offset } of exrAttributes(bytes, view)) {
    if (name === "dataWindow" && type === "box2i" && length === 16) {
      const coordinate = (i: number) => view.getInt32(offset + i * 4, true);
      return {
        width: coordinate(2) - coordinate(0) + 1,
        height: coordinate(3) - coordinate(1) + 1,
      };
    }
  }
}

type ReadRange = (limit: number, offset: number) => Promise<Uint8Array>;

async function dimensions(read: ReadRange) {
  const bytes = await read(64 * 1024, 0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0);
  if (magic === 0x762f3101) return exrSize(bytes, view);
  if (magic === 0x49492a00 || magic === 0x4d4d002a) {
    // TIFF writers often put the image directory after the pixels. Give the
    // parser a copy with that directory directly after its eight-byte header.
    const littleEndian = bytes[0] === 0x49;
    const offset = view.getUint32(4, littleEndian);
    if (offset >= 8 && offset + 32 > bytes.length) {
      const directory = await read(4096, offset);
      const header = new Uint8Array(8 + directory.length);
      header.set(bytes.subarray(0, 8));
      new DataView(header.buffer).setUint32(4, 8, littleEndian);
      header.set(directory, 8);
      return imageSize(header);
    }
  }
  if (view.getUint16(0) === 0x233f) {
    const text = new TextDecoder().decode(bytes);
    const match =
      /^#\?(?:RADIANCE|RGBE)\s/.test(text) &&
      /^[-+]Y\s+(\d+)\s+[-+]X\s+(\d+)\s*$/m.exec(text);
    if (match) return { width: Number(match[2]), height: Number(match[1]) };
    return;
  }
  return imageSize(bytes);
}

export async function readTextureSize(
  name: string,
  read: ReadRange,
): Promise<TextureSize | undefined> {
  if (assetKind(name) !== "Images" || /\.svgz?$/i.test(name)) return;
  try {
    const size = await dimensions(read);
    if (
      size &&
      [size.width, size.height].every((n) => Number.isSafeInteger(n) && n > 0)
    )
      return { width: size.width, height: size.height };
  } catch {
    // Missing, unsupported or incomplete headers can still use name hints.
  }
}

export function prepareMaterial<T>(
  file: T,
  path: string,
  dimensions?: TextureSize,
  choice: MaterialQuality | "Auto" = "Auto",
): MaterialInput<T> {
  if (suggestHdri(path, dimensions, choice)) {
    return {
      file,
      path,
      dimensions,
      quality: "Shared",
      hdri: dimensions ?? true,
    };
  }
  return {
    path,
    file,
    dimensions,
    quality: choice === "Auto" ? materialQuality(path, dimensions) : choice,
  };
}

export async function prepareMaterials(
  files: File[],
  choice: MaterialQuality | "Auto",
  signal?: AbortSignal,
) {
  const materials: MaterialInput<File>[] = [];
  // Limit simultaneous reads for folders on mounted drives.
  for (let i = 0; i < files.length && !signal?.aborted; i += 8) {
    const batch = await Promise.all(
      files.slice(i, i + 8).map(async (file) => {
        const path = file.webkitRelativePath || file.name;
        if (path.split("/").some((part) => part.startsWith("."))) return;
        if (choice !== "Auto" && !canBeHdri(path))
          return { path, file, quality: choice };
        const dimensions = await readTextureSize(
          file.name,
          async (limit, offset) =>
            new Uint8Array(
              await file.slice(offset, offset + limit).arrayBuffer(),
            ),
        );
        return prepareMaterial(file, path, dimensions, choice);
      }),
    );
    for (const item of batch) if (item) materials.push(item);
  }
  return materials;
}
