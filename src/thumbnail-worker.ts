import { parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import {
  ImageMagick,
  MagickFormat,
  MagickImageInfo,
  initializeImageMagick,
} from "@imagemagick/magick-wasm";

await initializeImageMagick(
  readFileSync(
    new URL(
      import.meta.url.endsWith(".ts")
        ? import.meta.resolve("@imagemagick/magick-wasm/magick.wasm")
        : "./magick.wasm",
      import.meta.url,
    ),
  ),
);

parentPort!.on("message", (source: string | Uint8Array) => {
  try {
    const upload = typeof source !== "string";
    const data = upload ? source : readFileSync(source);
    if (upload) {
      const info = MagickImageInfo.create(data);
      if (
        !["PNG", "JPEG", "WEBP"].includes(info.format) ||
        info.width * info.height > 40000000
      )
        throw new Error("Unsupported preview");
    }
    const result = ImageMagick.read(data, (image) => {
      image.autoOrient();
      image.strip();
      function scaled(edge: number) {
        if (Math.max(image.width, image.height) > edge)
          image.thumbnail(edge, edge);
        return image.write(MagickFormat.WebP, (data) => Buffer.from(data));
      }
      const large = upload ? scaled(1600) : undefined;
      const thumb = scaled(420);
      return { thumb, image: large ?? thumb };
    });
    parentPort!.postMessage(result);
  } catch {
    parentPort!.postMessage(null);
  }
});
