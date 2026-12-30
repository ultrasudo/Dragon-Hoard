import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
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

const initial = { q: "", kind: "", tag: "", offset: 0 };
function App() {
  const [filters, setFilters] = useState(initial);
  const [data, setData] = useState<Gallery | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [selected, select] = useState<Asset>();
  const [revision, reload] = useState(0);
  const { q, kind, tag, offset } = filters;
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
          if (next && offset && !next.assets.length)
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
            className={!kind && !tag ? "active" : ""}
            onClick={() => filter(initial)}
          >
            <LayoutGrid />
            <span>All assets</span>
            {data?.total}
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
            <div className="title">
              <div>
                <small>{data.root}</small>
                <h2>
                  {kind || "All assets"} <em>{data.matched}</em>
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
          edit={edit}
          close={() => select(undefined)}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
