import { canBeHdri } from "./hdri";
import { hdriDimensions, hdriImage } from "./hdriImage";

async function preview(file: File) {
  if (canBeHdri(file.name)) {
    const { width, height, rgba, size } = await hdriImage(file.name, file);
    const canvas = new OffscreenCanvas(width, height);
    canvas
      .getContext("2d")!
      .putImageData(new ImageData(rgba, width, height), 0, 0);
    return { canvas, size };
  }
  // Display panoramas already have their exposure and color applied.
  const size = await hdriDimensions(file.name, file);
  if (!size) throw new Error("Unsupported panorama size");
  const scale = Math.min(1, 1600 / Math.max(size.width, size.height));
  const bitmap = await createImageBitmap(file, {
    resizeWidth: Math.max(1, Math.round(size.width * scale)),
    resizeHeight: Math.max(1, Math.round(size.height * scale)),
    resizeQuality: "high",
  });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    return { canvas, size };
  } finally {
    bitmap.close();
  }
}

// Keep large source files and decoded floating point buffers off the UI thread.
self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const { canvas, size } = await preview(file);
    const image = await canvas.convertToBlob({
      type: "image/webp",
      quality: 0.9,
    });
    self.postMessage({ image, size });
  } catch {
    self.postMessage(null);
  }
};
