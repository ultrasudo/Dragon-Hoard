import { parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import {
  ImageMagick,
  MagickFormat,
  initializeImageMagick,
} from "@imagemagick/magick-wasm";

await initializeImageMagick(
  readFileSync(new URL("./magick.wasm", import.meta.url)),
);
parentPort!.on("message", (file: string) => {
  try {
    const bytes = ImageMagick.read(readFileSync(file), (image) => {
      image.autoOrient();
      if (Math.max(image.width, image.height) > 420) image.thumbnail(420, 420);
      image.strip();
      return image.write(MagickFormat.WebP, (data) => Buffer.from(data));
    });
    parentPort!.postMessage(bytes);
  } catch {
    parentPort!.postMessage(null);
  }
});
