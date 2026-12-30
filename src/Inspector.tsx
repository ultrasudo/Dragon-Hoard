import { UnityPreview } from "./unity/UnityPreview";
import { OfflineAsset, type RequestTransfer } from "./OfflineControls";
import { MetadataEditor } from "./MetadataEditor";
import type { AssetDetails } from "./assetDetails";
import { assetArt, coverId, previewUrl } from "./artwork";
import type { Pack } from "./packs";
import { lazy, Suspense, useEffect, useState } from "react";
import { Download, X, File, Film, ImagePlus, Package } from "lucide-react";
import { MediaVisibility } from "./MediaVisibility";
import { bytes, fileUrl } from "./api";
import { canHide, extension, mediaType } from "./formats";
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
export function Inspector({
  entry,
  offline,
  request,
  library,
  visibilityChanged,
  metadataSaved,
  close,
  edit,
  pack,
  previews,
  openPack,
}: {
  entry: Entry;
  library: string;
  offline: boolean;
  request?: RequestTransfer;
  visibilityChanged: () => void;
  metadataSaved: (details: AssetDetails) => void;
  close: () => void;
  edit: EditTag;
  pack?: Pack;
  previews: () => void;
  openPack: (id: string) => void;
}) {
  const cover = coverId(entry.previews);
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
        {entry.kind === "Unity packages" ? (
          <UnityPreview
            entry={entry}
            library={library}
            indexed={visibilityChanged}
            offline={offline}
            openPack={openPack}
          />
        ) : size === undefined ? (
          "Loading…"
        ) : size < 0 ? (
          offline ? (
            "Connect the network drive to preview this asset."
          ) : (
            "File unavailable"
          )
        ) : (
          <Preview entry={entry} size={size} pack={pack} />
        )}
      </div>
      <h3>{entry.name}</h3>
      <p>{entry.path}</p>
      {request && (
        <OfflineAsset
          asset={entry}
          library={library}
          offline={offline}
          request={request}
        />
      )}
      {pack && (
        <button className="pack-link" onClick={() => openPack(pack.id)}>
          <Package />
          <span>{pack.name}</span>
        </button>
      )}
      <button
        disabled={offline && !entry.previews.length}
        className="preview-link"
        onClick={previews}
      >
        {entry.previews.length ? (
          <>
            {cover ? <img alt="" src={previewUrl(cover, true)} /> : <Film />}
            Previews ({entry.previews.length})
          </>
        ) : (
          <>
            <ImagePlus />
            Add previews
          </>
        )}
      </button>
      {!offline && canHide(entry.kind) && (
        <MediaVisibility
          paths={new Set([entry.path])}
          hide={!entry.previewOnly}
          library={library}
          changed={visibilityChanged}
        />
      )}
      <fieldset className="asset-fields" disabled={offline}>
        <Tags tags={entry.tags} edit={edit} />
        <MetadataEditor entry={entry} library={library} saved={metadataSaved} />
      </fieldset>
      <dl>
        <dt>Format</dt>
        <dd>{extension(entry.name).toUpperCase() || "—"}</dd>
        <dt>File size</dt>
        <dd>{size != null && size >= 0 ? bytes(size) : "—"}</dd>
      </dl>
      {(!offline || (size !== undefined && size >= 0)) && (
        <a
          className="primary"
          download={entry.name}
          href={fileUrl(entry.path) + "&download"}
        >
          <Download />
          {window.desktop ? "Save a copy" : "Download"}
        </a>
      )}
    </aside>
  );
}
