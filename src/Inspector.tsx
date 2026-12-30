import { assetArt, previewUrl } from "./artwork";
import type { Pack } from "./packs";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  Download,
  X,
  File,
  ImagePlus,
  Package,
  Eye,
  EyeOff,
} from "lucide-react";
import { bytes, fileUrl, saveImageSelection } from "./api";
import { extension, mediaType } from "./formats";
import type { Asset as Entry } from "./catalog";
import { Tags, type EditTag } from "./Tags";

const Model = lazy(() => import("./Model"));
function Preview({
  entry,
  size,
  pack,
}: {
  entry: Entry;
  size: number;
  pack?: Pack;
}) {
  const url = fileUrl(entry.path);
  const family = mediaType(entry.name).split("/")[0];
  const [failed, setFailed] = useState(false);
  const onError = () => setFailed(true);
  const artwork = assetArt(entry, pack);
  const cover = artwork ? (
    <img className="cover-art" alt={entry.name + " cover"} src={artwork} />
  ) : null;
  if (failed) return cover ?? <p>Preview unavailable</p>;
  if (family === "audio")
    return (
      <>
        {cover}
        <audio controls src={url} onError={onError} />
      </>
    );
  if (cover && family === "application" && extension(entry.name) !== "glb")
    return cover;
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
function ImageVisibility({
  entry,
  library,
  changed,
}: {
  entry: Entry;
  library: string;
  changed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await saveImageSelection(
        library,
        new Set([entry.path]),
        !entry.previewOnly,
      );
      changed();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update visibility.",
      );
      setBusy(false);
    }
  }
  return (
    <>
      <button className="visibility" disabled={busy} onClick={toggle}>
        {entry.previewOnly ? <Eye /> : <EyeOff />}
        {entry.previewOnly ? "Restore as asset" : "Mark preview-only"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function Inspector({
  entry,
  library,
  visibilityChanged,
  close,
  edit,
  pack,
  previews,
  openPack,
}: {
  entry: Entry;
  library: string;
  visibilityChanged: () => void;
  close: () => void;
  edit: EditTag;
  pack?: Pack;
  previews: () => void;
  openPack: () => void;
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
          <Preview entry={entry} size={size} pack={pack} />
        )}
      </div>
      <h3>{entry.name}</h3>
      <p>{entry.path}</p>
      {pack && (
        <button className="pack-link" onClick={openPack}>
          <Package />
          <span>{pack.name}</span>
        </button>
      )}
      <button className="preview-link" onClick={previews}>
        {entry.previews.length ? (
          <>
            <img alt="" src={previewUrl(entry.previews[0], true)} />
            Preview images ({entry.previews.length})
          </>
        ) : (
          <>
            <ImagePlus />
            Add preview images
          </>
        )}
      </button>
      {entry.kind === "Images" && (
        <ImageVisibility
          entry={entry}
          library={library}
          changed={visibilityChanged}
        />
      )}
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
