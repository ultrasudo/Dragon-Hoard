import { useEffect, useReducer, useRef, useState } from "react";
import { canHide } from "./formats";
import type { Gallery, Asset } from "./catalog";
import { normalizeTag } from "./assetDetails";
export const initial = {
  view: "",
  pack: "",
  q: "",
  kind: "",
  tag: "",
  offset: 0,
};

export function useGallery() {
  const [filters, setFilters] = useState(initial);
  const [data, setData] = useState<Gallery | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [selected, select] = useState<Asset>();
  const [marked, mark] = useState<Set<string>>();
  const media = data?.assets.filter((asset) => canHide(asset.kind)) ?? [];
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
  const [revision, reload] = useReducer((value) => value + 1, 0);
  const { q, kind, tag, offset, pack, view } = filters;
  const previewOnly = view === "preview-only";
  const rescan = useRef(false);
  function refresh() {
    select(undefined);
    rescan.current = true;
    reload();
  }

  const pendingImport = useRef<string | undefined>(undefined);
  function imported(path?: string) {
    if (!path) {
      filter({ ...initial, kind: "Materials" });
      reload();
      return;
    }
    filter({ ...initial, q: path });
    pendingImport.current = path;
  }

  function filter(change: Partial<typeof initial>) {
    pendingImport.current = undefined;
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

    setBusy(true);
    const timer = setTimeout(
      async () => {
        try {
          if (rescan.current) {
            params.set("refresh", "1");
            rescan.current = false;
          }
          const res = await fetch("/api/gallery?" + params, {
            signal: controller.signal,
          });
          if (!res.ok) throw new Error();
          const next: Gallery | null = await res.json();
          if (controller.signal.aborted) return;
          setData(next);
          mark(undefined);
          const importedPath = pendingImport.current;
          pendingImport.current = undefined;
          select((asset) =>
            next?.assets.find(
              (item) => item.path === (importedPath ?? asset?.path),
            ),
          );
          setError("");
          if (next && pack && !next.packs.some((p) => p.id === pack))
            setFilters(initial);
          else if (next && kind && !next.kinds.some(([name]) => name === kind))
            setFilters({ ...filters, kind: "", offset: 0 });
          else if (next && tag && !next.tags.some(([name]) => name === tag))
            setFilters({ ...filters, tag: "", offset: 0 });
          else if (next && offset && !next.assets.length)
            setFilters({ ...filters, offset: 0 });
        } catch {
          if (!controller.signal.aborted)
            setError("Library unavailable. Check access and refresh.");
        } finally {
          if (!controller.signal.aborted) {
            setBusy(false);
          }
        }
      },
      q ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [filters, revision]);

  const drive = data?.drive;
  useEffect(() => {
    if (!drive) return;
    const controller = new AbortController();
    let pending = false;
    async function check() {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const response = await fetch("/api/drive/status", {
          signal: controller.signal,
        });
        if (!response.ok) return;
        const status = await response.json();
        if (!controller.signal.aborted && status.online !== drive?.online) {
          if (status.online) rescan.current = true;
          reload();
        }
      } catch {
        // Closing or switching the library cancels the status request.
      } finally {
        pending = false;
      }
    }
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [drive]);

  function libraryChanged() {
    setError("");
    mark(undefined);
    select(undefined);
    setData(undefined);
    setFilters(initial);
    reload();
  }

  async function choose(network = false) {
    document.getElementById("settings")?.hidePopover();
    try {
      if (await window.desktop?.choose(network)) libraryChanged();
    } catch {
      setError(
        "Unable to open this library. Check that the folder is mounted and readable.",
      );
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
    const normalized = normalizeTag(value);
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
    reload();
  }

  return {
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
  };
}
