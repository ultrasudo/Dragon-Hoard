import type { ThumbnailSource } from "./thumbnails";
import { parentPort } from "node:worker_threads";
import { openAsBlob, readFileSync } from "node:fs";
import { canBeHdri, suggestHdri } from "./hdri";
import { hdriDimensions, hdriImage } from "./hdriImage";
import { inlineLimit, maxPreviewPixels } from "./limits";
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

// Cache a single panorama for the card, inspector and enlarged view. Texture
// maps must still go through the ordinary thumbnail path, without tone mapping.
async function panorama(file: string, hdri: boolean) {
  const blob = await openAsBlob(file);
  const size = await hdriDimensions(file, blob);
  if (size && (hdri || suggestHdri(file, size, "Auto"))) {
    try {
      const { rgba, width, height } = await hdriImage(file, blob, size);
      const settings = new MagickReadSettings({
        width,
        height,
        depth: 8,
        format: MagickFormat.Rgba,
      });
      return ImageMagick.read(new Uint8Array(rgba.buffer), settings, (image) =>
        image.write(MagickFormat.WebP, (data) => Buffer.from(data)),
      );
    } catch {
      // Some image variants are only supported by ImageMagick.
    }
  }
  if (blob.size > inlineLimit) throw new Error("Unsupported thumbnail");
}

parentPort!.on("message", async (source: ThumbnailSource) => {
  try {
    const upload = source instanceof Uint8Array;
    if (!upload && canBeHdri(source.file)) {
      const image = await panorama(source.file, source.hdri);
      if (image) {
        parentPort!.postMessage({ thumb: image, image });
        return;
      }
    }
    const data = upload ? source : readFileSync(source.file);
    const settings = new MagickReadSettings({
      format: upload ? undefined : source.format,
      frameIndex: 0,
      frameCount: 1,
    });
    const info = MagickImageInfo.create(data, settings);
    const pixelLimit = upload ? maxPreviewPixels : 8192 * 8192;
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
