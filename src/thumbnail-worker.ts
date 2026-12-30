import type { ThumbnailSource } from "./thumbnails";
import { parentPort } from "node:worker_threads";
import { readFileSync } from "node:fs";
import {
  ImageMagick,
  MagickFormat,
  MagickImageInfo,
  MagickReadSettings,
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

parentPort!.on("message", (source: ThumbnailSource) => {
  try {
    const upload = source instanceof Uint8Array;
    const data = upload ? source : readFileSync(source.file);
    const settings = new MagickReadSettings({
      format: upload ? undefined : source.format,
      frameIndex: 0,
      frameCount: 1,
    });
    const info = MagickImageInfo.create(data, settings);
    const pixelLimit = upload ? 40_000_000 : 8192 * 8192;
    if (
      !info.width ||
      !info.height ||
      info.width * info.height > pixelLimit ||
      (upload && !["PNG", "JPEG", "WEBP"].includes(info.format))
    )
      throw new Error("Unsupported preview");

    const result = ImageMagick.read(data, settings, (image) => {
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
