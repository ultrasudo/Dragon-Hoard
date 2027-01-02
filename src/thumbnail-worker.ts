import type { ThumbnailSource } from "./thumbnails";
import type { ThumbnailMode } from "./artwork";
import { parentPort } from "node:worker_threads";
import { openAsBlob, readFileSync } from "node:fs";
import { canBeHdri, suggestHdri } from "./hdri";
import { hdriDimensions, hdriImage } from "./hdriImage";
import { hdriPixelLimit, inlineLimit, maxPreviewPixels } from "./limits";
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

// An explicit map assignment takes precedence over panorama name and size hints.
async function floatingPointPreview(
  file: string,
  mode?: Exclude<ThumbnailMode, "tonemapped">,
) {
  const blob = await openAsBlob(file);
  const size = await hdriDimensions(file, blob);
  const displacement = mode === "displacement";
  // Use ImageMagick for ordinary TIFF maps, including their orientation tags.
  if (
    size &&
    (displacement
      ? !/\.tiff?$/i.test(file)
      : mode === "hdri" || suggestHdri(file, size, "Auto"))
  ) {
    try {
      const { rgba, width, height } = await hdriImage(file, blob, size, mode);
      const settings = new MagickReadSettings({
        width,
        height,
        depth: 8,
        format: MagickFormat.Rgba,
      });
      return ImageMagick.read(
        new Uint8Array(rgba.buffer),
        settings,
        (image) => {
          if (displacement)
            image.settings.setDefine(MagickFormat.WebP, "lossless", true);
          return image.write(MagickFormat.WebP, (data) => Buffer.from(data));
        },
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
    const toneMapped = !upload && source.mode === "tonemapped";
    if (!upload && source.mode !== "tonemapped" && canBeHdri(source.file)) {
      const image = await floatingPointPreview(source.file, source.mode);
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
    const pixelLimit = upload
      ? maxPreviewPixels
      : toneMapped
        ? hdriPixelLimit
        : 8192 * 8192;
    if (
      !info.width ||
      !info.height ||
      info.width * info.height > pixelLimit ||
      (toneMapped && Math.max(info.width, info.height) > 16384) ||
      (upload && !["PNG", "JPEG", "WEBP"].includes(info.format))
    )
      throw new Error("Unsupported preview");

    // Reduce a 16K JPEG during decode. Its values are already display-ready.
    if (toneMapped && info.format === MagickFormat.Jpeg)
      settings.setDefine(MagickFormat.Jpeg, "size", "1600x1600");
    const result = ImageMagick.read(data, settings, (image) => {
      image.autoOrient();
      image.strip();
      if (!upload && source.mode === "displacement") {
        // Alpha can store unrelated data. Keep it out of the resize and
        // prevent premultiplication from converting height samples to black.
        image.hasAlpha = false;
        image.settings.setDefine(MagickFormat.WebP, "lossless", true);
      }
      function scaled(edge: number) {
        if (Math.max(image.width, image.height) > edge)
          image.thumbnail(edge, edge);
        return image.write(MagickFormat.WebP, (data) => Buffer.from(data));
      }
      const large = upload ? scaled(1600) : undefined;
      const thumb = scaled(toneMapped ? 1600 : 420);
      return { thumb, image: large ?? thumb };
    });
    parentPort!.postMessage(result);
  } catch {
    parentPort!.postMessage(null);
  }
});
