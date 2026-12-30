import { PackDialog } from "./PackDialog";
import { PreviewDialog, type PreviewSelection } from "./PreviewDialog";
import { packArt } from "./artwork";
import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  Package,
  ImagePlus,
  Pencil,
  Layers,
  LayoutGrid,
  EyeOff,
  Eye,
  LibraryBig,
  Search,
  RefreshCw,
  Tags,
  ChevronLeft,
  ChevronRight,
  Plus,
  X,
} from "lucide-react";
import type { Gallery, Asset } from "./catalog";
import { ImageVisibility } from "./ImageVisibility";
import { Inspector } from "./Inspector";
import { AssetCard, icons } from "./AssetCard";
import "./style.css";
import "./packs.css";

const initial = { view: "", pack: "", q: "", kind: "", tag: "", offset: 0 };
function App() {
  const [filters, setFilters] = useState(initial);
  const [data, setData] = useState<Gallery | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [selected, select] = useState<Asset>();
  const [marked, mark] = useState<Set<string>>();
  const images = data?.assets.filter((asset) => asset.kind === "Images") ?? [];
  function openAsset(asset: Asset) {
    if (!marked) {
      select(asset);
      return;
    }
    const next = new Set(marked);
    if (next.has(asset.path)) next.delete(asset.path);
    else next.add(asset.path);
    mark(next);
  }
  const [revision, reload] = useState(0);
  const { q, kind, tag, offset, pack, view } = filters;
  const previewOnly = view === "preview-only";
  const [editing, setEditing] = useState<"new" | "edit">();
  const [preview, setPreview] = useState<PreviewSelection>();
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
  const [refresh, setRefresh] = useState(false);
  function filter(change: Partial<typeof initial>) {
    mark(undefined);
    setFilters({ ...filters, offset: 0, ...change });
    select(undefined);
  }

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      view,
      kind,
      q,
      pack,
      tag,
      offset: String(offset),
    });
    if (refresh) params.set("refresh", "1");
    setBusy(true);
    const timer = setTimeout(
      async () => {
        try {
          const res = await fetch("/api/gallery?" + params, {
            signal: controller.signal,
          });
          if (!res.ok) throw new Error();
          const next: Gallery | null = await res.json();
          if (controller.signal.aborted) return;
          setData(next);
          mark(undefined);
          select(
            (asset) =>
              asset && next?.assets.find((item) => item.path === asset.path),
          );
          setError("");
          if (next && pack && !next.packs.some((p) => p.id === pack))
            setFilters(initial);
          else if (next && kind && !next.kinds.some(([name]) => name === kind))
            setFilters({ ...filters, kind: "", offset: 0 });
          else if (next && offset && !next.assets.length)
            setFilters({ ...filters, offset: 0 });
        } catch {
          if (!controller.signal.aborted)
            setError("Library unavailable. Check access and refresh.");
        } finally {
          if (!controller.signal.aborted) {
            setBusy(false);
            setRefresh(false);
          }
        }
      },
      q ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, revision, refresh]);

  async function choose() {
    try {
      if (await window.desktop?.choose()) {
        select(undefined);
        setData(undefined);
        setFilters(initial);
        reload((v) => v + 1);
      }
    } catch {
      setError("Unable to open this library.");
    }
  }

  async function edit(action: "add" | "remove", value: string) {
    if (!selected || !data) return;
    const response = await fetch(
      "/api/tags?" + new URLSearchParams({ path: selected.path }),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: data.id, action, tag: value }),
      },
    );
    if (!response.ok) throw new Error();
    const normalized = value
      .trim()
      .replace(/^#+/, "")
      .trim()
      .normalize()
      .toLowerCase();
    select((current) =>
      current === selected
        ? {
            ...current,
            tags:
              action === "add"
                ? [...new Set([...current.tags, normalized])].sort()
                : current.tags.filter((t) => t !== normalized),
          }
        : current,
    );
    reload((v) => v + 1);
  }

  const add = (
    <button className="primary" onClick={choose}>
      <Plus />
      Open library
    </button>
  );
  const pages = data ? Math.ceil(data.matched / 60) : 0;
  return (
    <>
      <nav>
        <header>
          <Layers className="logo" />
          Dragon Hoard
        </header>
        <div className="filters">
          {window.desktop && add}
          <h4>Library</h4>
          <button
            className={!kind && !tag && !pack && !previewOnly ? "active" : ""}
            onClick={() => filter(initial)}
          >
            <LayoutGrid />
            <span>All assets</span>
            {current || previewOnly ? null : data?.total}
          </button>
          {!previewOnly &&
            data?.kinds.map(([type, count]) => {
              const Icon = icons[type];
              return (
                <button
                  key={type}
                  className={kind === type ? "active" : ""}
                  onClick={() => filter({ kind: type === kind ? "" : type })}
                >
                  <Icon />
                  <span>{type}</span>
                  {count}
                </button>
              );
            })}
          {data && (
            <>
              <button
                className={previewOnly ? "active" : ""}
                onClick={() => filter({ ...initial, view: "preview-only" })}
              >
                <EyeOff />
                <span>Preview only</span>
                {data.previewOnlyCount}
              </button>
              <div className="group-heading">
                <h4>Packs</h4>
                <button
                  aria-label="New pack"
                  title="New pack"
                  onClick={() => setEditing("new")}
                >
                  <Plus />
                </button>
              </div>
              {data.packs.map((item) => (
                <button
                  key={item.id}
                  className={pack === item.id ? "pack-row active" : "pack-row"}
                  onClick={() => openPack(pack === item.id ? "" : item.id)}
                >
                  {packArt(item) ? (
                    <img alt="" src={packArt(item)} loading="lazy" />
                  ) : (
                    <Package />
                  )}
                  <span>{item.name}</span>
                  {item.count}
                </button>
              ))}
              {!data.packs.length && (
                <p>Group assets into packs and share cover art.</p>
              )}
            </>
          )}
          <h4>Tags</h4>
          {!data?.tags.length && <p>Tag an asset to find it here.</p>}
          {data?.tags.map(([name, count]) => (
            <button
              className={tag === name ? "active" : ""}
              key={name}
              onClick={() => filter({ tag: tag === name ? "" : name })}
            >
              <Tags />
              <span>{name}</span>
              {count}
            </button>
          ))}
        </div>
      </nav>
      <main>
        <header>
          <label>
            <Search />
            <input
              type="search"
              placeholder="Search assets, tags, creators and sources"
              aria-label="Search assets and tags"
              value={q}
              onChange={(e) => filter({ q: e.target.value })}
            />
          </label>
          {data && (
            <button className="new-pack" onClick={() => setEditing("new")}>
              <Plus />
              Add pack
            </button>
          )}
          <button
            title="Refresh library"
            disabled={busy}
            onClick={() => {
              select(undefined);
              setRefresh(true);
            }}
          >
            <RefreshCw />
          </button>
        </header>
        {error ? (
          <p role="alert">{error}</p>
        ) : data === null ? (
          <section className="empty">
            <LibraryBig />
            <h2>Start your library</h2>
            <p>Choose your collection to see all its assets here.</p>
            {add}
          </section>
        ) : !data ? (
          <p>Reading library…</p>
        ) : (
          <>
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
                    <button onClick={managePackPreviews}>
                      <ImagePlus />
                      {current.previews.length
                        ? "Preview images (" + current.previews.length + ")"
                        : "Add preview images"}
                    </button>
                    <button onClick={() => setEditing("edit")}>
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
                {!current && <small>{data.root}</small>}
                <h2>
                  {previewOnly
                    ? "Preview only"
                    : kind || (current ? "Pack assets" : "All assets")}{" "}
                  <em>{data.matched}</em>
                </h2>
              </div>
              {tag && (
                <button className="active" onClick={() => filter({ tag: "" })}>
                  #{tag}
                  <X />
                </button>
              )}
              {!marked && images.length > 1 && (
                <button
                  className="select-images"
                  disabled={busy}
                  onClick={() => {
                    select(undefined);
                    mark(new Set());
                  }}
                >
                  {previewOnly ? <Eye /> : <EyeOff />}
                  {previewOnly ? "Restore images" : "Hide images"}
                </button>
              )}
              {busy && <small>Updating…</small>}
              {pages > 1 && (
                <div className="pages">
                  <button
                    aria-label="Previous page"
                    disabled={!!marked || !offset}
                    onClick={() => filter({ offset: offset - 60 })}
                  >
                    <ChevronLeft />
                  </button>
                  {offset / 60 + 1} / {pages}
                  <button
                    aria-label="Next page"
                    disabled={!!marked || offset + 60 >= data.matched}
                    onClick={() => filter({ offset: offset + 60 })}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
            </div>
            {marked && (
              <div className="image-actions">
                <small aria-live="polite">{marked.size} selected</small>
                <button
                  onClick={() =>
                    mark(
                      marked.size === images.length
                        ? new Set()
                        : new Set(images.map((asset) => asset.path)),
                    )
                  }
                >
                  {marked.size === images.length
                    ? "Clear page"
                    : "Select images on page"}
                </button>
                <ImageVisibility
                  library={data.id}
                  paths={marked}
                  hide={!previewOnly}
                  changed={() => reload((v) => v + 1)}
                />
                <button onClick={() => mark(undefined)}>Cancel</button>
              </div>
            )}
            {!!data.skipped && <p>{data.skipped} locations unavailable</p>}
            <section
              className="results"
              key={JSON.stringify(filters) + data.id}
            >
              {!data.matched && (
                <p>
                  {data.total
                    ? "No matching assets."
                    : previewOnly
                      ? "No preview-only images. Mark an image in the inspector or when adding previews."
                      : current
                        ? "This pack has no visible assets."
                        : data.previewOnlyCount
                          ? "All images are in Preview only."
                          : "Your library is empty."}
                </p>
              )}
              <div className="grid">
                {data.assets.map((asset) => (
                  <AssetCard
                    key={asset.path}
                    asset={asset}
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
      {data && selected && (
        <Inspector
          key={selected.path}
          entry={selected}
          library={data.id}
          visibilityChanged={() => reload((v) => v + 1)}
          metadataSaved={(details) => {
            select((asset) =>
              asset?.path === selected.path ? { ...asset, details } : asset,
            );
            reload((v) => v + 1);
          }}
          pack={packs.get(selected.packId ?? "")}
          openPack={() => openPack(selected.packId)}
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
            reload((v) => v + 1);
          }}
        />
      )}
      {data && preview && (
        <PreviewDialog
          {...preview}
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
            reload((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
