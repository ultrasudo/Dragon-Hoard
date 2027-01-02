import { UnrealPreview } from "./UnrealPackageType";
import { unrealPackage } from "./unreal";
import type { PreviewModel } from "./layout";
import { fileEditorTitle } from "./fileEdits";
import type { ArchiveSummary } from "./archives/reader";
import { ArchiveDetails } from "./archives/ArchiveDetails";
import { UnrealDetails } from "./UnrealDetails";
import { UnityPreview } from "./unity/UnityPreview";
import { OfflineAsset, type RequestTransfer } from "./OfflineControls";
import { selectVersion } from "./assetFiles";
import { inlineLimit } from "./limits";
import type { LinkedFile, ModelView } from "./modelPreview";
import { SaveView, type PreviewOwner } from "./SaveView";
import { BlendPreview } from "./BlendPreview";
import { canBeHdri, hdriCandidate } from "./hdri";
import { HdriPreview } from "./HdriPreview";
import { usdLayer } from "./materialLayout";
import {
  ModelChoices,
  ModelMaterials,
  useMaterialSelection,
} from "./ModelChoices";
import { MetadataEditor } from "./MetadataEditor";
import { LearningPanel } from "./LearningPanel";
import type { AssetDetails } from "./assetDetails";
import { assetArt, coverId, previewUrl, thumbnailUrl } from "./artwork";
import type { Pack } from "./packs";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import {
  Archive,
  BookOpen,
  Box,
  Layers,
  Download,
  X,
  Film,
  ImagePlus,
  Package,
  FolderPen,
  Trash2,
} from "lucide-react";
import { FilePreview, FontPreview } from "./FilePreview";
import { MediaVisibility } from "./MediaVisibility";
import { bytes, fileUrl } from "./api";
import {
  assetKind,
  canHide,
  extension,
  isArchive,
  mediaType,
  rasterFormat,
  substanceFormat,
} from "./formats";
import type { Asset as Entry } from "./catalog";
import { Tags, type EditTag } from "./Tags";

const MaterialPreview = lazy(() => import("./MaterialPreview"));
const Model = lazy(() => import("./Model"));
const PdfBook = lazy(() => import("./PdfBook"));

function savedStill(entry: Entry) {
  const id = coverId(entry.previews);
  if (id) return previewUrl(id, id.startsWith("file-"));
  if (entry.cover) return assetArt(entry);
}

// Keep a live camera open while saving more angles. On the next inspection
// the saved view can be shown without downloading the model or its textures.
function LivePreview({
  entry,
  children,
}: {
  entry: Entry;
  children: ReactNode;
}) {
  const still = savedStill(entry);
  const [live, setLive] = useState(!still);
  const [failed, setFailed] = useState("");
  if (live || !still) return children;
  return (
    <>
      {failed === still ? (
        <p>Saved preview unavailable.</p>
      ) : (
        <img src={still} alt="Saved preview" onError={() => setFailed(still)} />
      )}
      <div className="save-view">
        <button type="button" onClick={() => setLive(true)}>
          <Box /> Open 3D view
        </button>
      </div>
    </>
  );
}

function Preview({
  entry,
  owner,
  materials,
  size,
  pack,
}: {
  entry: Entry;
  owner: PreviewOwner;
  materials: LinkedFile[];
  size: number;
  pack?: Pack;
}) {
  const url = fileUrl(entry.path);
  const model = /\.(glb|gltf|vrm|obj|stl|ply|fbx)$/i.test(entry.name);
  const family = mediaType(entry.name).split("/")[0];
  const [failed, setFailed] = useState("");
  const [view, setView] = useState<ModelView>();
  const onError = () =>
    setFailed(
      family === "audio" || family === "video"
        ? "This device could not play the file."
        : "This device could not display the image.",
    );
  const [coverFailed, setCoverFailed] = useState(false);
  const [openHdri, setOpenHdri] = useState(false);
  const artwork = !coverFailed && assetArt(entry, pack, materials);
  const cover = artwork ? (
    <img
      alt={entry.name + " cover"}
      src={artwork}
      onError={() => setCoverFailed(true)}
    />
  ) : null;
  if (unrealPackage(entry.name))
    return (
      <UnrealPreview entry={entry} library={owner.library} cover={cover} />
    );
  if (!size) return <p>Empty file</p>;
  if (entry.kind === "Books") {
    if (extension(entry.name) === "pdf")
      return (
        <Suspense fallback={cover || "Opening PDF…"}>
          <PdfBook url={url} name={entry.name} cover={cover} />
        </Suspense>
      );
    return (
      cover || (
        <>
          <BookOpen />
          <p className="book-note">
            Download the {extension(entry.name).toUpperCase()} to read it in
            your preferred app.
          </p>
        </>
      )
    );
  }
  const toneMapped = entry.files?.toneMapped?.includes(entry.path);
  if (
    toneMapped ||
    entry.hdri ||
    (entry.files?.hdri ? canBeHdri(entry.name) : hdriCandidate(entry.name))
  ) {
    if (entry.path === owner.path && savedStill(entry) && cover && !openHdri)
      return (
        <>
          {cover}
          <div className="save-view">
            <button type="button" onClick={() => setOpenHdri(true)}>
              Open HDRI preview
            </button>
          </div>
        </>
      );
    return (
      <HdriPreview
        name={entry.name}
        src={thumbnailUrl(
          entry.path,
          toneMapped ? "tonemapped" : entry.files?.hdri ? "hdri" : undefined,
        )}
        toneMapped={toneMapped}
        owner={owner}
      />
    );
  }
  const substance = substanceFormat(entry.name);
  if (substance)
    return (
      cover ?? (
        <div className="substance-preview">
          <Layers size={32} />
          <strong>{substance}</strong>
          <small>
            Attach a preview or an exported base color map to see the material
            here.
          </small>
        </div>
      )
    );
  if (failed) {
    return cover ? (
      <>
        {cover}
        <p>{failed}</p>
      </>
    ) : (
      <FilePreview url={url} size={size} note={failed} />
    );
  }
  if (family === "audio")
    return (
      <>
        {cover}
        <audio controls src={url} onError={onError} />
      </>
    );
  if (cover && family === "application" && (!model || size > inlineLimit))
    return cover;
  if (isArchive(entry.name))
    return (
      <>
        <Archive size={38} />
        <p>{extension(entry.name).toUpperCase()} archive</p>
      </>
    );
  if (family === "video") return <video controls src={url} onError={onError} />;
  if (
    entry.kind === "Fonts" &&
    /\.(woff2?|ttf|otf)$/i.test(entry.name) &&
    size <= 16 * 1024 * 1024
  )
    return <FontPreview url={url} size={size} />;
  if (size > inlineLimit)
    return (
      <FilePreview
        url={url}
        size={size}
        note={
          family === "image" || model
            ? "Inline viewer limit is 64 MiB."
            : undefined
        }
      />
    );
  if (family === "image")
    return <img src={url} alt={entry.name} onError={onError} />;
  if (model)
    return (
      <LivePreview entry={entry}>
        <Suspense fallback="Loading viewer…">
          <Model
            path={entry.path}
            size={size}
            materials={materials}
            onReady={setView}
            onError={setFailed}
          />
          {view && <SaveView view={view} owner={owner} />}
        </Suspense>
      </LivePreview>
    );
  return <FilePreview url={url} size={size} />;
}
export function Inspector({
  entry,
  mediaKey,
  previewModel,
  changeModel,
  offline,
  synology,
  request,
  library,
  visibilityChanged,
  archiveIndexed,
  metadataSaved,
  close,
  edit,
  pack,
  previews,
  manageFiles,
  openPack,
}: {
  entry: Entry;
  mediaKey: string;
  previewModel: PreviewModel;
  changeModel: (model: PreviewModel) => void;
  library: string;
  offline: boolean;
  synology: boolean;
  request?: RequestTransfer;
  visibilityChanged: () => void;
  archiveIndexed: (summary?: ArchiveSummary) => void;
  metadataSaved: (details: AssetDetails) => void;
  close: () => void;
  edit: EditTag;
  pack?: Pack;
  previews: () => void;
  manageFiles: (remove: boolean) => void;
  openPack: (id: string) => void;
}) {
  const cover = coverId(entry.previews);
  const owner: PreviewOwner = {
    library,
    path: entry.path,
    count: entry.previews.length,
    offline,
    changed: visibilityChanged,
  };
  const [choice, choose] = useState(entry.path);
  const formats = entry.files?.formats ?? [];
  const lessons = entry.files?.learning?.lessons ?? [];
  const versionLabel = entry.hdri
    ? "Resolution"
    : lessons.length
      ? "Lesson"
      : "File format";
  const licenseFile = entry.files?.licenseFile;
  const { path, versions } = selectVersion(
    entry.path,
    [...lessons, ...formats],
    choice,
    offline ? (entry.localFiles ?? []) : undefined,
  );
  const name = path.split("/").pop()!;
  const needsCopy =
    synology && !(entry.localFiles?.includes(path) ?? entry.local);
  const materials = useMaterialSelection(entry, path, offline);
  // Preview and download the chosen format. All edits and transfers still
  // belong to the primary asset.
  const active: Entry =
    path === entry.path
      ? entry
      : { ...entry, path, name, kind: assetKind(name), unity: undefined };
  const [measurement, setMeasurement] = useState<{
    path: string;
    mediaKey: string;
    size: number;
  }>();
  const size =
    measurement?.path === path && measurement.mediaKey === mediaKey
      ? measurement.size
      : undefined;
  useEffect(() => {
    const controller = new AbortController();
    function measured(size: number) {
      if (!controller.signal.aborted) setMeasurement({ path, mediaKey, size });
    }
    fetch(fileUrl(path), { method: "HEAD", signal: controller.signal })
      .then((res) =>
        measured(res.ok ? Number(res.headers.get("Content-Length")) : -1),
      )
      .catch(() => measured(-1));
    return () => controller.abort();
  }, [path, mediaKey]);
  return (
    <aside className="inspector">
      <header>
        Inspector
        <button
          className="icon-button"
          aria-label="Close inspector"
          onClick={close}
        >
          <X />
        </button>
      </header>
      <div className="preview" key={mediaKey + path}>
        {extension(name) === "blend" && (needsCopy || size !== undefined) ? (
          <BlendPreview
            key={materials.level}
            path={path}
            owner={owner}
            quality={materials.level}
            cover={savedStill(entry)}
            unavailable={
              needsCopy
                ? "Keep this file offline to render it in Blender."
                : size === -1
                  ? offline
                    ? "Reconnect the network drive to render again."
                    : "File unavailable."
                  : size === 0
                    ? "Empty file."
                    : undefined
            }
          />
        ) : needsCopy && active.kind === "Unity packages" ? (
          "Keep this file offline to preview it on this computer."
        ) : active.kind === "Unity packages" ? (
          <UnityPreview
            entry={active}
            library={library}
            indexed={visibilityChanged}
            offline={offline || synology}
            synology={synology}
            openPack={openPack}
          />
        ) : entry.kind === "Materials" &&
          (path === entry.path ||
            (entry.files?.model?.materialSet &&
              (usdLayer(path) || substanceFormat(path)))) &&
          materials.files.some((m) => !m.dependency && rasterFormat(m.path)) ? (
          <LivePreview entry={entry}>
            <Suspense fallback="Loading maps…">
              <MaterialPreview
                key={materials.level}
                files={materials.files}
                model={previewModel}
                changeModel={changeModel}
              />
            </Suspense>
          </LivePreview>
        ) : size === undefined ? (
          "Loading…"
        ) : size < 0 ? (
          offline ? (
            "Connect the network drive to preview this asset."
          ) : (
            "File unavailable"
          )
        ) : (
          <Preview
            key={
              extension(name) === "gltf" || substanceFormat(name)
                ? materials.level
                : undefined
            }
            entry={active}
            size={size}
            pack={pack}
            materials={materials.files}
            owner={owner}
          />
        )}
      </div>
      <h3>
        {entry.files?.model?.primaryMap?.name ??
          (entry.hdri ? name : entry.name)}
      </h3>
      <p>{path}</p>
      {isArchive(name) && needsCopy ? (
        <p>Keep this archive offline to inspect its contents.</p>
      ) : isArchive(name) ? (
        <ArchiveDetails
          key={path}
          library={library}
          path={path}
          offline={offline}
          readOnly={synology}
          cached={path === entry.path ? entry.archive : undefined}
          indexed={path === entry.path ? archiveIndexed : undefined}
          openPack={openPack}
        />
      ) : (
        path === entry.path &&
        (entry.kind === "Unreal projects" ||
          entry.kind === "Unreal assets") && (
          <UnrealDetails
            entry={entry}
            size={size}
            library={library}
            offline={offline}
          />
        )
      )}
      {entry.files?.model &&
      (entry.kind !== "Unreal projects" ||
        formats.length > 0 ||
        entry.files.model.materials.length > 0) ? (
        <>
          {versions.length > 0 && (
            <ModelChoices
              entry={entry}
              versions={versions}
              path={path}
              choose={choose}
            />
          )}
          <ModelMaterials
            selection={materials}
            library={library}
            asset={entry.path}
            path={path}
            offline={offline}
            request={request}
          />
        </>
      ) : (
        versions.length > 1 && (
          <label className="field asset-formats">
            {versionLabel}
            <select
              aria-label={versionLabel}
              value={path}
              onChange={(e) => choose(e.target.value)}
            >
              {versions.map((option) => (
                <option key={option} value={option}>
                  {entry.hdri
                    ? entry.hdri.resolutions[option] +
                      " · " +
                      extension(option).toUpperCase()
                    : entry.files?.toneMapped?.includes(option)
                      ? "Tone-mapped · " + option.split("/").pop()
                      : option.split("/").pop() +
                        (option === entry.path
                          ? " (main)"
                          : lessons.length && formats.includes(option)
                            ? " (alternate)"
                            : "")}
                </option>
              ))}
            </select>
          </label>
        )
      )}
      {entry.hdri && (
        <>
          {versions.length === 1 && <p>{entry.hdri.resolutions[path]}</p>}
          {size !== undefined && size >= 0 && (
            <a
              className="primary"
              download={name}
              href={fileUrl(path) + "&download"}
            >
              <Download /> Download HDRI
            </a>
          )}
          <p>Shared with {entry.hdri.owner}</p>
        </>
      )}
      <LearningPanel entry={entry} library={library} offline={offline} />
      {synology ? (
        <p>
          Open this library as a mounted network drive to edit files, tags and
          credits or extract packages.
        </p>
      ) : (
        <div className="asset-file-actions">
          <button disabled={offline} onClick={() => manageFiles(false)}>
            <FolderPen />
            {entry.hdri ? "Edit on parent asset" : fileEditorTitle(entry.name)}
          </button>
          {!entry.hdri && (
            <button
              disabled={offline}
              className="danger"
              title="Delete asset"
              aria-label="Delete asset"
              onClick={() => manageFiles(true)}
            >
              <Trash2 />
            </button>
          )}
        </div>
      )}
      {licenseFile &&
        (!offline ||
          (entry.localFiles
            ? entry.localFiles.includes(licenseFile)
            : entry.local)) && (
          <a
            className="asset-license"
            href={fileUrl(licenseFile) + "&download"}
            download={licenseFile.split("/").pop()}
          >
            <Download />
            <span>License · {licenseFile.split("/").pop()}</span>
          </a>
        )}
      {request && (
        <OfflineAsset
          asset={entry}
          variant={
            materials.primaryMap ? (materials.files[0]?.path ?? path) : path
          }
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
        className="secondary preview-link"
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
      <fieldset className="asset-fields" disabled={offline || synology}>
        <Tags tags={entry.tags} edit={edit} />
        <MetadataEditor entry={entry} library={library} saved={metadataSaved} />
      </fieldset>
      <dl>
        <dt>Format</dt>
        <dd>{extension(name).toUpperCase() || "—"}</dd>
        <dt>File size</dt>
        <dd>{size != null && size >= 0 ? bytes(size) : "—"}</dd>
      </dl>
      {!entry.hdri && (!offline || (size !== undefined && size >= 0)) && (
        <a
          className="primary"
          download={name}
          href={fileUrl(path) + "&download"}
        >
          <Download />
          {entry.files?.toneMapped?.includes(path)
            ? "Download tone-mapped image"
            : path === entry.path && entry.unreal
              ? "Save " + extension(name).toUpperCase() + " only"
              : window.desktop
                ? "Save a copy"
                : "Download"}
        </a>
      )}
    </aside>
  );
}
