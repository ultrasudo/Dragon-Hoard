import type { PreviewBytes, ThumbnailMode } from "./artwork";
import { Worker } from "node:worker_threads";
import { stat } from "node:fs/promises";
import { rasterFormat } from "./formats";
import {
  hdriPreviewLimit,
  hdriTimeout,
  inlineLimit,
  toneMappedPreviewLimit,
} from "./limits";
import { canBeHdri } from "./hdri";
import type { MagickFormat } from "@imagemagick/magick-wasm";

// Serialize image decodes away from the desktop event loop.
let worker: Worker | undefined;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, Uint8Array>();

export type ThumbnailSource =
  { file: string; format: MagickFormat; mode?: ThumbnailMode } | Uint8Array;
function render(source: ThumbnailSource) {
  const thread = (worker ??= new Worker(
    new URL(
      import.meta.url.endsWith(".ts")
        ? "./thumbnail-worker.ts"
        : "./thumbnail-worker.mjs",
      import.meta.url,
    ),
  ));
  return new Promise<PreviewBytes>((resolve, reject) => {
    function failed() {
      clearTimeout(timeout);
      worker = undefined;
      void thread.terminate();
      reject(new Error("Preview failed"));
    }
    const largeImage =
      "file" in source &&
      (source.mode === "tonemapped" || canBeHdri(source.file));
    const timeout = setTimeout(failed, largeImage ? hdriTimeout : 15000);
    thread.once("error", failed);
    thread.once("message", (bytes) => {
      clearTimeout(timeout);
      thread.off("error", failed);
      thread.unref();
      if (bytes) resolve(bytes);
      else reject(new Error("Unsupported format"));
    });
    thread.ref();
    thread.postMessage(source);
  });
}

function enqueue<T>(work: () => Promise<T>) {
  const task = queue.then(work);
  queue = task.catch(() => {});
  return task;
}

export function preparePreview(data: Buffer, signal: AbortSignal) {
  const png = data
    .subarray(0, 8)
    .equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const jpeg = data[0] === 255 && data[1] === 216 && data[2] === 255;
  const webp =
    data.toString("latin1", 0, 4) === "RIFF" &&
    data.toString("latin1", 8, 12) === "WEBP";
  if (!png && !jpeg && !webp) throw new Error("Invalid preview");
  return enqueue(() => {
    signal.throwIfAborted();
    return render(data);
  });
}
export function thumbnail(
  file: string,
  signal: AbortSignal,
  mode?: ThumbnailMode,
) {
  return enqueue(async () => {
    signal.throwIfAborted();
    const { size, mtimeMs } = await stat(file);
    const format = rasterFormat(file);
    const limit =
      mode === "tonemapped"
        ? toneMappedPreviewLimit
        : canBeHdri(file)
          ? hdriPreviewLimit
          : inlineLimit;
    if (!format || !size || size > limit)
      throw new Error("Unsupported thumbnail");
    const key = JSON.stringify([file, mtimeMs, size, mode]);
    const cached = cache.get(key);
    if (cached) return cached;
    const { thumb: bytes } = await render({ file, format, mode });
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(key, bytes);
    return bytes;
  });
}
