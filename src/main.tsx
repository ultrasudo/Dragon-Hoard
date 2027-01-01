import "./theme.css";
import { useTransfers, OfflineSettings } from "./OfflineControls";
import { SynologyDialog } from "./SynologyDialog";
import { ImportAsset } from "./ImportAsset";
import { EditFiles, type FileAction } from "./EditFiles";
import { UpdatePrompt } from "./UpdatePrompt";
import { pageSize } from "./limits";
import { PackDialog } from "./PackDialog";
import { PreviewDialog, type PreviewSelection } from "./PreviewDialog";
import { packArt } from "./artwork";
import { type CSSProperties, useState } from "react";
import { LibrarySidebar } from "./LibrarySidebar";
import { initial, useGallery } from "./useGallery";
import { MetadataDrafts } from "./MetadataEditor";
import { createRoot } from "react-dom/client";
import {
  Download,
  FolderOpen,
  HardDrive,
  Network,
  Server,
  LogOut,
  Package,
  ImagePlus,
  Pencil,
  EyeOff,
  Eye,
  LibraryBig,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
} from "lucide-react";
import { MediaVisibility } from "./MediaVisibility";
import { Inspector } from "./Inspector";
import { AssetCard } from "./AssetCard";
import "./style.css";
import "./packs.css";
import { Settings, ViewSwitch, useLayout } from "./Settings";
import "./settings.css";

function App() {
  const preferences = useLayout();
  const { layout } = preferences;
  const {
    data,
    filters,
    filter,
    previewOnly,
    busy,
    error,
    selected,
    select,
    openAsset,
    marked,
    mark,
    media,
    refresh,
    choose,
    libraryChanged,
    imported,
    edit,
    reload,
  } = useGallery();
  const { q, kind, tag, offset, pack, view } = filters;
  const { request, dialog } = useTransfers(data?.id, reload);
  const localView = view === "local";
  const [editing, setEditing] = useState<"new" | "edit">();
  const [preview, setPreview] = useState<PreviewSelection>();
  const [files, setFiles] = useState<FileAction>();
  const [fileNotice, setFileNotice] = useState<{
    library: string;
    message: string;
  }>();
  const [fileRevision, setFileRevision] = useState(0);
  const packs = new Map(data?.packs.map((item) => [item.id, item]));
  const current = packs.get(pack);
  function openPack(id = "") {
    filter({ ...initial, pack: id });
  }
  function managePackPreviews() {
    if (current)
      setPreview({
        target: { pack: current.id },
        name: current.name,
        previews: current.previews,
      });
  }
  const [connecting, setConnecting] = useState(false);
  const synology = data?.drive?.synology;
  function connect() {
    document.getElementById("settings")?.hidePopover();
    setConnecting(true);
  }
  async function disconnect() {
    if (!data) return;
    document.getElementById("settings")?.hidePopover();
    await window.desktop?.disconnectSynology(data.id);
    reload();
  }
  const offline = data?.drive?.online === false;
  const mediaKey = [
    fileRevision,
    data?.drive?.scannedAt,
    data?.drive?.revision,
    offline,
  ].join("/");
  const add = (
    <button className={data ? "secondary" : "primary"} onClick={() => choose()}>
      <FolderOpen />
      Open library
    </button>
  );
  const networkButton = window.desktop && (
    <button className="network-button" onClick={() => choose(true)}>
      <Network />
      Open network drive
    </button>
  );
  const synologyButton = window.desktop && (
    <button className="network-button" onClick={connect}>
      <Server />
      Connect to Synology
    </button>
  );
  const pages = data ? Math.ceil(data.matched / pageSize) : 0;
  return (
    <>
      {connecting && (
        <SynologyDialog
          location={synology}
          close={() => setConnecting(false)}
          connected={() => {
            setConnecting(false);
            libraryChanged();
          }}
        />
      )}
      {layout.sidebar && (
        <LibrarySidebar
          data={data}
          filters={filters}
          filter={filter}
          previewOnly={previewOnly}
          add={add}
          openPack={openPack}
          addPack={() => setEditing("new")}
        />
      )}
      <main>
        <UpdatePrompt selecting={!!marked?.size} />
        <header>
          <label className="search-field">
            <Search />
            <input
              type="search"
              placeholder="Search assets…"
              title="Search assets, formats, tags, creators, sources and licenses"
              aria-label="Search assets and tags"
              value={q}
              onChange={(e) => filter({ q: e.target.value })}
            />
          </label>
          {data && !offline && (
            <ImportAsset
              library={data}
              imported={imported}
              notice={(message) => setFileNotice({ library: data.id, message })}
            />
          )}
          {data && !offline && (
            <button
              title="Add pack"
              aria-label="Add pack"
              className="toolbar-action secondary"
              onClick={() => setEditing("new")}
            >
              <Plus />
              <span>Add pack</span>
            </button>
          )}
          <button
            className="icon-button"
            aria-label="Refresh library"
            title="Refresh library"
            disabled={busy}
            onClick={refresh}
          >
            <RefreshCw />
          </button>
          <Settings preferences={preferences}>
            {window.desktop && (
              <fieldset className="library-settings">
                <legend>Library</legend>
                {data && (
                  <p>
                    {data.drive?.directory ?? data.root}
                    {!!data.drive?.scannedAt && (
                      <>
                        <br />
                        Last scan{" "}
                        {new Date(data.drive.scannedAt).toLocaleString()}
                      </>
                    )}
                  </p>
                )}
                <button onClick={() => choose()}>
                  <HardDrive />
                  Open local folder
                </button>
                {networkButton}
                {synologyButton}
                {synology && !offline && (
                  <button onClick={disconnect}>
                    <LogOut />
                    Sign out of DSM
                  </button>
                )}
              </fieldset>
            )}
            {data?.drive && <OfflineSettings data={data} request={request} />}
          </Settings>
        </header>
        {error ? (
          <p role="alert">{error}</p>
        ) : data === null ? (
          <section className="empty">
            <LibraryBig />
            <h2>Start your library</h2>
            <p>Choose your collection to see all its assets here.</p>
            {add}
            {networkButton}
            {synologyButton}
          </section>
        ) : !data ? (
          <p>Reading library…</p>
        ) : (
          <>
            {data.drive && (
              <div className={"drive-bar" + (offline ? " offline" : "")}>
                <Network />
                <span title={data.drive.directory}>{data.root}</span>
                <small role="status">
                  {synology
                    ? offline
                      ? "Synology offline"
                      : "Synology · File Station"
                    : offline
                      ? "Drive offline"
                      : "Network drive"}
                </small>
                <button
                  aria-pressed={localView}
                  onClick={() => filter({ view: localView ? "" : "local" })}
                >
                  <HardDrive /> Local only
                </button>
                <button
                  disabled={busy}
                  onClick={offline && synology ? connect : refresh}
                >
                  {offline ? "Reconnect" : "Rescan"}
                </button>
              </div>
            )}
            {(data.packs.length > 0 ||
              data.previewOnlyCount > 0 ||
              previewOnly) && (
              <select
                className="mobile-packs"
                aria-label="Select pack"
                value={view || pack}
                onChange={(e) =>
                  e.target.value === "preview-only"
                    ? filter({ ...initial, view: "preview-only" })
                    : openPack(e.target.value)
                }
              >
                <option value="">All assets</option>
                <option value="preview-only">
                  Preview only ({data.previewOnlyCount})
                </option>
                {data.packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {current && (
              <section className="pack-heading">
                <button
                  className="pack-art"
                  onClick={managePackPreviews}
                  aria-label="View pack artwork"
                  disabled={offline && !current.previews.length}
                >
                  {packArt(current) ? (
                    <img src={packArt(current)} alt="Pack cover" />
                  ) : (
                    <Package />
                  )}
                </button>
                <div className="pack-summary">
                  <small>
                    PACK · {current.count}{" "}
                    {current.count === 1 ? "ASSET" : "ASSETS"}
                  </small>
                  <h2>{current.name}</h2>
                  <div className="pack-tools">
                    <button
                      disabled={offline && !current.previews.length}
                      onClick={managePackPreviews}
                    >
                      <ImagePlus />
                      {current.previews.length
                        ? "Previews (" + current.previews.length + ")"
                        : "Add previews"}
                    </button>
                    {data.drive && (
                      <button
                        disabled={offline}
                        onClick={() =>
                          request({ kind: "pack", pack: current.id })
                        }
                      >
                        <Download />
                        Keep pack offline
                      </button>
                    )}
                    <button
                      disabled={offline}
                      onClick={() => setEditing("edit")}
                    >
                      <Pencil />
                      Edit pack
                    </button>
                  </div>
                </div>
                <button aria-label="Close pack" onClick={() => openPack()}>
                  <X />
                </button>
              </section>
            )}
            <div className="title">
              <div>
                {!current && !data.drive && (
                  <small title={data.root}>{data.root}</small>
                )}
                <h2>
                  {previewOnly
                    ? "Preview only"
                    : kind ||
                      (localView
                        ? "Available offline"
                        : current
                          ? "Pack assets"
                          : "All assets")}{" "}
                  <em>{data.matched}</em>
                </h2>
              </div>
              <ViewSwitch {...preferences} />
              {tag && (
                <button className="active" onClick={() => filter({ tag: "" })}>
                  #{tag}
                  <X />
                </button>
              )}
              {!offline && !marked && media.length > 1 && (
                <button
                  className="secondary select-images"
                  aria-label={previewOnly ? "Restore media" : "Hide media"}
                  title={previewOnly ? "Restore media" : "Hide media"}
                  disabled={busy}
                  onClick={() => {
                    select(undefined);
                    mark(new Set());
                  }}
                >
                  {previewOnly ? <Eye /> : <EyeOff />}
                  <span>{previewOnly ? "Restore media" : "Hide media"}</span>
                </button>
              )}
              {busy && <small>Updating…</small>}
              {pages > 1 && (
                <div className="pages">
                  <button
                    aria-label="Previous page"
                    disabled={!!marked || !offset}
                    onClick={() => filter({ offset: offset - pageSize })}
                  >
                    <ChevronLeft />
                  </button>
                  {offset / pageSize + 1} / {pages}
                  <button
                    aria-label="Next page"
                    disabled={!!marked || offset + pageSize >= data.matched}
                    onClick={() => filter({ offset: offset + pageSize })}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
            </div>
            {fileNotice?.library === data.id && (
              <div className="file-notice" role="status">
                <span>{fileNotice.message}</span>
                <button
                  aria-label="Dismiss file update"
                  onClick={() => setFileNotice(undefined)}
                >
                  <X />
                </button>
              </div>
            )}
            {marked && (
              <div className="image-actions">
                <small aria-live="polite">{marked.size} selected</small>
                <button
                  onClick={() =>
                    mark(
                      marked.size === media.length
                        ? new Set()
                        : new Set(media.map((asset) => asset.path)),
                    )
                  }
                >
                  {marked.size === media.length
                    ? "Clear page"
                    : "Select media on page"}
                </button>
                <MediaVisibility
                  library={data.id}
                  paths={marked}
                  hide={!previewOnly}
                  changed={reload}
                />
                <button onClick={() => mark(undefined)}>Cancel</button>
              </div>
            )}
            {!!data.skipped && (
              <p>
                {data.skipped} locations unavailable.{" "}
                {data.drive && "Some entries may be out of date."}
              </p>
            )}
            <section
              className="results"
              key={JSON.stringify(filters) + data.id}
            >
              {!data.matched && (
                <p>
                  {data.total
                    ? "No matching assets."
                    : localView
                      ? "No local copies here. Open an asset and choose Make available offline."
                      : previewOnly
                        ? "No preview-only files. Mark an image or video in the inspector or when adding previews."
                        : current
                          ? "This pack has no visible assets."
                          : data.previewOnlyCount
                            ? "All files are in Preview only."
                            : offline
                              ? "Connect the drive to scan your library."
                              : "Your library is empty."}
                </p>
              )}
              <div
                className={[
                  "grid",
                  layout.view,
                  layout.details ? "" : "simple",
                ].join(" ")}
                style={{ "--size": layout.size } as CSSProperties}
              >
                {data.assets.map((asset) => (
                  <AssetCard
                    key={mediaKey + asset.path}
                    asset={asset}
                    library={data.id}
                    pack={packs.get(asset.packId ?? "")}
                    selecting={!!marked}
                    selected={
                      marked
                        ? marked.has(asset.path)
                        : selected?.path === asset.path
                    }
                    open={() => openAsset(asset)}
                  />
                ))}
              </div>
            </section>
          </>
        )}
      </main>
      {dialog}
      {files && files.library === data?.id && (
        <EditFiles
          {...files}
          close={() => setFiles(undefined)}
          done={(trash) => {
            setFiles(undefined);
            if (files.remove) select(undefined);
            setFileRevision((value) => value + 1);
            setFileNotice({
              library: files.library,
              message:
                (files.remove ? "Asset moved to trash." : "Asset updated.") +
                (trash
                  ? " Previous files are in " + trash + " at the library root."
                  : ""),
            });
            reload();
          }}
        />
      )}
      {data && selected && (
        <Inspector
          key={data.id + selected.path}
          mediaKey={mediaKey}
          previewModel={layout.previewModel}
          changeModel={(previewModel) => preferences.change({ previewModel })}
          request={data.drive ? request : undefined}
          offline={offline}
          synology={!!synology}
          entry={selected}
          manageFiles={(remove) =>
            setFiles({
              library: data.id,
              path: selected.hdri?.owner ?? selected.path,
              remove,
            })
          }
          library={data.id}
          visibilityChanged={reload}
          archiveIndexed={(result) => {
            // Keep the inspected archive open if detection moves it out of
            // the current category, including the last item in Archives.
            if (
              kind &&
              (result?.projects ||
                result?.assets ||
                result?.maps ||
                selected.archive)
            )
              imported(selected.path);
            else reload();
          }}
          metadataSaved={(details) => {
            select((asset) =>
              asset?.path === selected.path ? { ...asset, details } : asset,
            );
            reload();
          }}
          pack={packs.get(selected.packId ?? "")}
          openPack={openPack}
          previews={() =>
            setPreview({
              target: { path: selected.path },
              name: selected.name,
              previews: selected.previews,
            })
          }
          edit={edit}
          close={() => select(undefined)}
        />
      )}
      {data && editing && (
        <PackDialog
          library={data}
          pack={editing === "edit" ? current : undefined}
          close={() => setEditing(undefined)}
          saved={(id) => {
            setEditing(undefined);
            openPack(id);
            reload();
          }}
        />
      )}
      {data && preview && (
        <PreviewDialog
          {...preview}
          readOnly={offline}
          library={data.id}
          close={() => setPreview(undefined)}
          update={(ids) => {
            const target = preview.target;
            if ("path" in target)
              select((asset) =>
                asset?.path === target.path
                  ? { ...asset, previews: ids }
                  : asset,
              );
            reload();
          }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <MetadataDrafts>
    <App />
  </MetadataDrafts>,
);
