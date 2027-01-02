import { useEffect, useState } from "react";
import { bytes } from "./api";
import { HdriPreview } from "./HdriPreview";
import type { ImportFile } from "./inboxFiles";
import type { TextureSize } from "./textureSize";
import {
  hdriPreviewLimit,
  hdriTimeout,
  toneMappedPreviewLimit,
} from "./limits";

type Result = { image: Blob; size?: TextureSize };

// Switching resolutions or closing the dialog releases the decoder's buffers.
function review(
  file: ImportFile,
  library: string,
  toneMapped: boolean,
  finish: (result?: Result) => void,
) {
  if ("inboxToken" in file) {
    const controller = new AbortController();
    fetch(
      "/api/inbox-preview?" +
        new URLSearchParams({ token: file.inboxToken }) +
        (toneMapped ? "&tonemapped=1" : ""),
      {
        headers: { "X-Hoard-Library": library },
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error();
        finish({ image: await response.blob(), size: file.dimensions });
      })
      .catch(() => finish());
    return () => controller.abort();
  }
  const worker = new Worker(new URL("./hdri-worker.ts", import.meta.url), {
    type: "module",
  });
  function dispose() {
    clearTimeout(timeout);
    worker.terminate();
  }
  function failed() {
    dispose();
    finish();
  }
  const timeout = setTimeout(failed, hdriTimeout);
  worker.onmessage = ({ data }) => {
    dispose();
    finish(data);
  };
  worker.onerror = failed;
  worker.postMessage(file);
  return dispose;
}

type Review = {
  file: ImportFile;
  preview?: Result & { src: string };
};

export function HdriReview({
  files: candidates,
  library = "",
  toneMapped = false,
  choosePrimary,
  save,
}: {
  files: ImportFile[];
  library?: string;
  toneMapped?: boolean;
  choosePrimary?: (file: ImportFile) => void;
  save?: (file: File) => void;
}) {
  const [cache] = useState(() => new WeakMap<ImportFile, Result>());
  const [selected, select] = useState<ImportFile>();
  const file =
    selected && candidates.includes(selected) ? selected : candidates[0];
  const [result, setResult] = useState<Review>();
  const limit = toneMapped ? toneMappedPreviewLimit : hdriPreviewLimit;
  const title = toneMapped ? "Tone-mapped preview" : "HDRI preview";
  useEffect(() => {
    setResult(undefined);
    if (!file || file.size > limit) return;
    let active = true;
    let src: string | undefined;
    function show(data?: Result) {
      if (!active) return;
      if (!data) return setResult({ file });
      cache.set(file, data);
      src = URL.createObjectURL(data.image);
      setResult({ file, preview: { ...data, src } });
    }
    let stop: (() => void) | undefined;
    const cached = cache.get(file);
    if (cached) show(cached);
    else stop = review(file, library, toneMapped, show);
    return () => {
      active = false;
      stop?.();
      if (src) URL.revokeObjectURL(src);
    };
  }, [cache, file, library, toneMapped, limit]);
  if (!file) return null;
  const current = result?.file === file ? result : undefined;
  const preview = current?.preview;
  const size = preview?.size;
  function add() {
    if (!save || !preview) return;
    const { image } = preview;
    const ext = image.type === "image/png" ? "png" : "webp";
    save(
      new File([image], file.name + " preview." + ext, { type: image.type }),
    );
  }
  return (
    <section className="hdri-review" aria-label={title}>
      <div>
        <b>{choosePrimary && candidates.length > 1 ? "Main HDRI" : title}</b>
        {size && (
          <small>
            {size.width} × {size.height}
          </small>
        )}
      </div>
      {candidates.length > 1 ? (
        <select
          aria-label={
            choosePrimary
              ? "Main HDRI"
              : toneMapped
                ? "Tone-mapped file"
                : "HDRI file"
          }
          value={candidates.indexOf(file)}
          onChange={(event) =>
            (choosePrimary ?? select)(candidates[Number(event.target.value)])
          }
        >
          {candidates.map((item, index) => (
            <option key={index} value={index}>
              {item.name} · {bytes(item.size)}
            </option>
          ))}
        </select>
      ) : !toneMapped ? (
        <small>{file.name}</small>
      ) : null}
      {preview ? (
        <HdriPreview
          key={preview.src}
          src={preview.src}
          name={file.name}
          toneMapped={toneMapped}
          save={save && add}
        />
      ) : (
        <small role="status">
          {file.size > limit
            ? `This file exceeds the ${bytes(limit)} preview limit. You can still import it.`
            : current
              ? "Preview unavailable. You can still import the original file."
              : toneMapped
                ? "Reading tone-mapped image…"
                : "Reading HDRI…"}
        </small>
      )}
    </section>
  );
}
