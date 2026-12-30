import { useState, useEffect } from "react";
import { Search, ChevronLeft, ChevronRight } from "lucide-react";
import type { Gallery } from "./catalog";
import type { Pack } from "./packs";

type PickerProps =
  | { paths: Set<string>; onChange: (paths: Set<string>) => void; pack?: Pack }
  | { onPick: (path: string) => void };

export function AssetPicker(props: PickerProps) {
  const artwork = "onPick" in props;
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
                ...(artwork ? { artwork: "1" } : {}),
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
  }, [q, offset, artwork]);
  const custom = new Set(
    data?.packs
      .filter((p) => p.folder === null && !artwork && p.id !== props.pack?.id)
      .map((p) => p.id),
  );
  const selectable =
    data?.assets.filter((a) => !a.packId || !custom.has(a.packId)) ?? [];
  const all =
    !artwork &&
    selectable.length > 0 &&
    selectable.every((a) => props.paths.has(a.path));
  function toggle(files: string[], remove: boolean) {
    if (artwork) return;
    const next = new Set(props.paths);
    for (const path of files)
      if (remove) next.delete(path);
      else next.add(path);
    props.onChange(next);
  }
  return (
    <div className="picker">
      <label>
        <Search />
        <input
          type="search"
          placeholder="Find assets"
          aria-label="Find assets"
          value={q}
          onChange={(event) => {
            search(event.target.value);
            page(0);
          }}
        />
      </label>
      <div className="picker-actions">
        {!artwork && (
          <>
            <button
              disabled={!selectable.length}
              onClick={() =>
                toggle(
                  selectable.map((a) => a.path),
                  all,
                )
              }
            >
              {all ? "Clear page" : "Select page"}
            </button>
            <small>{props.paths.size} selected</small>
          </>
        )}
        {data && data.matched > 60 && (
          <div className="pages">
            <button
              aria-label="Previous assets"
              disabled={!offset}
              onClick={() => page(offset - 60)}
            >
              <ChevronLeft />
            </button>
            {offset / 60 + 1}/{Math.ceil(data.matched / 60)}
            <button
              aria-label="Next assets"
              disabled={offset + 60 >= data.matched}
              onClick={() => page(offset + 60)}
            >
              <ChevronRight />
            </button>
          </div>
        )}
      </div>
      <div className="choices" key={q + offset}>
        {!data ? (
          <p>{failed ? "Could not load assets." : "Loading…"}</p>
        ) : !data.matched ? (
          <p>No matching assets</p>
        ) : (
          data.assets.map((a) => {
            if (artwork)
              return (
                <button
                  className="art-choice"
                  title={a.path}
                  key={a.path}
                  onClick={() => props.onPick(a.path)}
                >
                  <img
                    loading="lazy"
                    alt=""
                    src={
                      "/api/thumbnail?" + new URLSearchParams({ path: a.path })
                    }
                  />
                  <span>{a.path}</span>
                </button>
              );
            const reserved = a.packId && custom.has(a.packId);
            return (
              <label key={a.path} title={a.path}>
                <input
                  type="checkbox"
                  checked={props.paths.has(a.path)}
                  disabled={!!reserved}
                  onChange={() => toggle([a.path], props.paths.has(a.path))}
                />
                <span>{a.path}</span>
                {reserved && <small>In another pack</small>}
              </label>
            );
          })
        )}
      </div>
    </div>
  );
}
