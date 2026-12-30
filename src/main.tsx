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
import { Inspector } from "./Inspector";
import { AssetCard, icons } from "./AssetCard";
import "./style.css";
import "./packs.css";

const initial = { pack: "", q: "", kind: "", tag: "", offset: 0 };
function App() {
  const [filters, setFilters] = useState(initial);
  const [data, setData] = useState<Gallery | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [selected, select] = useState<Asset>();
  const [revision, reload] = useState(0);
  const { q, kind, tag, offset, pack } = filters;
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
    setFilters({ ...filters, offset: 0, ...change });
    select(undefined);
  }

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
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
          setError("");
          if (next && pack && !next.packs.some((p) => p.id === pack))
            setFilters(initial);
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
            className={!kind && !tag && !pack ? "active" : ""}
            onClick={() => filter(initial)}
          >
            <LayoutGrid />
            <span>All assets</span>
            {current ? null : data?.total}
          </button>
          {data?.kinds.map(([type, count]) => {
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
              placeholder="Search assets and tags"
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
            {data.packs.length > 0 && (
              <select
                className="mobile-packs"
                aria-label="Select pack"
                value={pack}
                onChange={(e) => openPack(e.target.value)}
              >
                <option value="">All assets</option>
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
                  {kind || (current ? "Pack assets" : "All assets")}{" "}
                  <em>{data.matched}</em>
                </h2>
              </div>
              {tag && (
                <button className="active" onClick={() => filter({ tag: "" })}>
                  #{tag}
                  <X />
                </button>
              )}
              {busy && <small>Updating…</small>}
              {pages > 1 && (
                <div className="pages">
                  <button
                    aria-label="Previous page"
                    disabled={!offset}
                    onClick={() => filter({ offset: offset - 60 })}
                  >
                    <ChevronLeft />
                  </button>
                  {offset / 60 + 1} / {pages}
                  <button
                    aria-label="Next page"
                    disabled={offset + 60 >= data.matched}
                    onClick={() => filter({ offset: offset + 60 })}
                  >
                    <ChevronRight />
                  </button>
                </div>
              )}
            </div>
            {!!data.skipped && <p>{data.skipped} locations unavailable</p>}
            <section
              className="results"
              key={JSON.stringify(filters) + data.id}
            >
              {!data.matched && (
                <p>
                  {data.total
                    ? "No matching assets."
                    : "Your library is empty."}
                </p>
              )}
              <div className="grid">
                {data.assets.map((asset) => (
                  <AssetCard
                    key={asset.path}
                    asset={asset}
                    pack={packs.get(asset.packId ?? "")}
                    selected={selected?.path === asset.path}
                    open={() => select(asset)}
                  />
                ))}
              </div>
            </section>
          </>
        )}
      </main>
      {selected && (
        <Inspector
          key={selected.path}
          entry={selected}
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
