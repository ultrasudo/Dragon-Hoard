import { lazy, Suspense, useEffect, useState } from "react";
import { Download, X, File } from "lucide-react";
import { bytes, fileUrl } from "./api";
import { extension, mediaType } from "./formats";
import type { Asset as Entry } from "./catalog";
import { Tags, type EditTag } from "./Tags";

const Model = lazy(() => import("./Model"));
function Preview({ entry, size }: { entry: Entry; size: number }) {
  const url = fileUrl(entry.path);
  const family = mediaType(entry.name).split("/")[0];
  const [failed, setFailed] = useState(false);
  const onError = () => setFailed(true);
  if (
    entry.cover &&
    (failed || (family === "application" && extension(entry.name) !== "glb"))
  )
    return <img alt={entry.name + " cover"} src={fileUrl(entry.cover)} />;
  if (failed) return <p>Preview unavailable</p>;
  if (family === "audio") return <audio controls src={url} onError={onError} />;
  if (family === "video") return <video controls src={url} onError={onError} />;
  if (size > 64 * 1024 * 1024) return <p>Too large for inline preview</p>;
  if (family === "image")
    return <img src={url} alt={entry.name} onError={onError} />;
  if (family === "text" && size < 512000)
    return <iframe title="File contents" sandbox="" src={url} />;
  if (extension(entry.name) === "glb")
    return (
      <Suspense fallback="Loading viewer…">
        <Model url={url} />
      </Suspense>
    );
  return (
    <>
      <File size={38} />
      <p>No inline preview</p>
    </>
  );
}
export function Inspector({
  entry,
  close,
  edit,
}: {
  entry: Entry;
  close: () => void;
  edit: EditTag;
}) {
  const [size, setSize] = useState<number>();
  useEffect(() => {
    const controller = new AbortController();
    fetch(fileUrl(entry.path), { method: "HEAD", signal: controller.signal })
      .then((res) =>
        setSize(res.ok ? Number(res.headers.get("Content-Length")) : -1),
      )
      .catch(() => setSize(-1));
    return () => controller.abort();
  }, [entry.path]);
  return (
    <aside className="inspector">
      <header>
        Inspector
        <button aria-label="Close inspector" onClick={close}>
          <X />
        </button>
      </header>
      <div className="preview">
        {size === undefined ? (
          "Loading…"
        ) : size < 0 ? (
          "File unavailable"
        ) : (
          <Preview entry={entry} size={size} />
        )}
      </div>
      <h3>{entry.name}</h3>
      <p>{entry.path}</p>
      <Tags tags={entry.tags} edit={edit} />
      <dl>
        <dt>Format</dt>
        <dd>{extension(entry.name).toUpperCase() || "—"}</dd>
        <dt>File size</dt>
        <dd>{size != null && size >= 0 ? bytes(size) : "—"}</dd>
      </dl>
      <a
        className="primary"
        download={entry.name}
        href={fileUrl(entry.path) + "&download"}
      >
        <Download />
        {window.desktop ? "Save a copy" : "Download"}
      </a>
    </aside>
  );
}
