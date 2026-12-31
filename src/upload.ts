import { manifestHeader } from "./assetFiles";

export interface UploadProgress {
  loaded: number;
  total: number;
}

interface Options {
  manifestSize?: number;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgress) => void;
}

// Send the original Blob so large assets stay disk-backed. XHR exposes
// upload progress separately from the library's final HTTP response.
export function postAssetFiles(
  url: string,
  library: string,
  body: Blob,
  { manifestSize = 0, signal, onProgress }: Options,
) {
  return new Promise<Response>((resolve, reject) => {
    signal?.throwIfAborted();
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.setRequestHeader("X-Hoard-Library", library);
    request.setRequestHeader("Content-Type", "application/octet-stream");
    if (manifestSize)
      request.setRequestHeader(manifestHeader, String(manifestSize));

    // Inbox files already on the NAS have no bytes in the request. Exclude
    // the JSON prefix so the total matches the files being uploaded.
    const total = body.size - manifestSize;
    const report = (sent: number) =>
      onProgress?.({
        loaded: Math.max(0, Math.min(sent, body.size) - manifestSize),
        total,
      });
    request.upload.onprogress = (event) => report(event.loaded);
    request.upload.onload = () => report(body.size);
    request.onload = () =>
      resolve(
        new Response(request.responseText || null, {
          status: request.status,
        }),
      );
    request.onerror = () =>
      reject(
        new TypeError("Upload failed. Check your connection and try again."),
      );
    request.onabort = () =>
      reject(
        signal?.reason ?? new DOMException("Upload stopped.", "AbortError"),
      );
    const stop = () => request.abort();
    signal?.addEventListener("abort", stop);
    request.onloadend = () => signal?.removeEventListener("abort", stop);
    report(0);
    request.send(body);
  });
}
