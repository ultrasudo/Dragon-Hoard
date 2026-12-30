import { pageSize } from "./limits";
import { useState, useEffect } from "react";
import { Film, Search, ChevronLeft, ChevronRight } from "lucide-react";
import type { Gallery } from "./catalog";
import type { Pack } from "./packs";
import type { PreviewTarget } from "./artwork";

interface PickerProps {
  paths: Set<string>;
  onChange: (paths: Set<string>) => void;
  pack?: Pack;
  artwork?: { target: PreviewTarget; limit: number };
}

export function AssetPicker({ paths, onChange, pack, artwork }: PickerProps) {
  const target = artwork?.target;
  const ownerPack = target && "pack" in target ? target.pack : "";
  const ownerFile = target && "path" in target ? target.path : "";
  const [inPack, setInPack] = useState(!!ownerPack);
  const [q, search] = useState("");
  const [offset, page] = useState(0);
  const [data, setData] = useState<Gallery>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setFailed(false);
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch(
            "/api/gallery?" +
              new URLSearchParams({
                q,
                offset: String(offset),
                ...(ownerPack || ownerFile
                  ? { artwork: "1", ownerPack, ownerFile }
                  : {}),
                ...(inPack ? { pack: ownerPack } : {}),
              }),
            { signal: controller.signal },
          );
          if (!response.ok) throw new Error();
          const gallery = await response.json();
          if (!controller.signal.aborted) setData(gallery);
        } catch {
          if (!controller.signal.aborted) setFailed(true);
        }
      },
      q ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, offset, ownerPack, ownerFile, inPack]);

  const reserved = new Set(
    data?.packs
      .filter((p) => p.folder === null && !artwork && p.id !== pack?.id)
      .map((p) => p.id),
  );
  const selectable =
    data?.assets
      .filter((a) => !a.alreadyAdded && !(a.packId && reserved.has(a.packId)))
      .map((a) => a.path) ?? [];
  const available = selectable.filter((path) => !paths.has(path));
  const remaining = artwork ? artwork.limit - paths.size : Infinity;
  const clearPage = selectable.length > 0 && !available.length;
  function toggle(files: string[], remove: boolean) {
    const next = new Set(paths);
    for (const path of files) {
      if (remove) next.delete(path);
      else next.add(path);
    }
    onChange(next);
  }
  return (
    <div className="picker">
      <div className="picker-search">
        <label>
          <Search />
          <input
            type="search"
            placeholder={artwork ? "Find images or videos" : "Find assets"}
            aria-label={artwork ? "Find images or videos" : "Find assets"}
            value={q}
            onChange={(event) => {
              search(event.target.value);
              page(0);
            }}
          />
        </label>
        {ownerPack && (
          <div className="switch">
            <button
              aria-pressed={inPack}
              onClick={() => {
                setInPack(true);
                page(0);
              }}
            >
              This pack
            </button>
            <button
              aria-pressed={!inPack}
              onClick={() => {
                setInPack(false);
                page(0);
              }}
            >
              All media
            </button>
          </div>
        )}
      </div>
      <div className="picker-actions">
        <button
          disabled={!selectable.length || (!clearPage && !remaining)}
          onClick={() =>
            toggle(
              clearPage ? selectable : available.slice(0, remaining),
              clearPage,
            )
          }
        >
          {clearPage
            ? "Clear page"
            : available.length > remaining && remaining
              ? "Select first " + remaining
              : "Select page"}
        </button>
        <small aria-live="polite">
          {paths.size}
          {artwork && "/" + artwork.limit} selected
        </small>
        {artwork && paths.size > 0 && (
          <button onClick={() => onChange(new Set())}>Clear all</button>
        )}
        {data && data.matched > pageSize && (
          <div className="pages">
            <button
              aria-label="Previous assets"
              disabled={!offset}
              onClick={() => page(offset - pageSize)}
            >
              <ChevronLeft />
            </button>
            {offset / pageSize + 1}/{Math.ceil(data.matched / pageSize)}
            <button
              aria-label="Next assets"
              disabled={offset + pageSize >= data.matched}
              onClick={() => page(offset + pageSize)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      <div
        className={artwork ? "choices art-grid" : "choices"}
        key={q + offset + inPack}
      >
        {!data ? (
          <p>{failed ? "Could not load assets." : "Loading…"}</p>
        ) : !data.matched ? (
          <p>
            {inPack
              ? "No matching images or videos in this pack. Try All media."
              : artwork
                ? "No matching images or videos."
                : "No matching assets"}
          </p>
        ) : (
          data.assets.map((a) => {
            const checked = paths.has(a.path);
            if (artwork)
              return (
                <button
                  className="art-choice"
                  title={a.path}
                  aria-label={a.path}
                  aria-pressed={checked}
                  key={a.path}
                  disabled={a.alreadyAdded || (!checked && !remaining)}
                  onClick={() => toggle([a.path], checked)}
                >
                  {a.kind === "Video" ? (
                    <span className="clip-icon">
                      <Film />
                    </span>
                  ) : (
                    <img
                      loading="lazy"
                      alt=""
                      src={
                        "/api/thumbnail?" +
                        new URLSearchParams({ path: a.path })
                      }
                    />
                  )}
                  {checked && <b>{[...paths].indexOf(a.path) + 1}</b>}
                  <span>{a.name}</span>
                  <small>
                    {a.alreadyAdded
                      ? "Already added"
                      : a.previewOnly
                        ? "Preview only"
                        : a.path.slice(0, -a.name.length) || "/"}
                  </small>
                </button>
              );
            const taken = !!a.packId && reserved.has(a.packId);
            return (
              <label key={a.path} title={a.path}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={taken}
                  onChange={() => toggle([a.path], checked)}
                />
                <span>{a.path}</span>
                {taken && <small>In another pack</small>}
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}
