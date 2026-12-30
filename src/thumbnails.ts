import { Worker } from "node:worker_threads";
import { stat } from "node:fs/promises";
import { mediaType } from "./formats";

// Serialize image decodes away from the desktop event loop.
let worker: Worker | undefined;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, Uint8Array>();

function render(file: string) {
  const thread = (worker ??= new Worker(
    new URL("./thumbnail-worker.mjs", import.meta.url),
  ));
  return new Promise<Uint8Array>((resolve, reject) => {
    function failed() {
      clearTimeout(timeout);
      worker = undefined;
      void thread.terminate();
      reject(new Error("Preview failed"));
    }
    const timeout = setTimeout(failed, 15000);
    thread.once("error", failed);
    thread.once("message", (bytes) => {
      clearTimeout(timeout);
      thread.off("error", failed);
      thread.unref();
      if (bytes) resolve(bytes);
      else reject(new Error("Unsupported format"));
    });
    thread.ref();
    thread.postMessage(file);
  });
}

export function thumbnail(file: string, signal: AbortSignal) {
  const task = queue.then(async () => {
    signal.throwIfAborted();
    const { size, mtimeMs } = await stat(file);
    if (!mediaType(file).startsWith("image/") || size > 64 * 1024 * 1024)
      throw new Error();
    const key = JSON.stringify([file, mtimeMs, size]);
    const cached = cache.get(key);
    if (cached) return cached;
    const bytes = await render(file);
    if (cache.size >= 128) cache.delete(cache.keys().next().value!);
    cache.set(key, bytes);
    return bytes;
  });
  queue = task.catch(() => {});
  return task;
}
