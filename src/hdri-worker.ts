import { hdriImage } from "./hdriImage";

// Keep large source files and decoded floating point buffers off the UI thread.
self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const { width, height, rgba, size } = await hdriImage(file.name, file);
    const canvas = new OffscreenCanvas(width, height);
    canvas
      .getContext("2d")!
      .putImageData(new ImageData(rgba, width, height), 0, 0);
    const image = await canvas.convertToBlob({
      type: "image/webp",
      quality: 0.9,
    });
    self.postMessage({ image, size });
  } catch {
    self.postMessage(null);
  }
};
