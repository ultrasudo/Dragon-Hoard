import { useState } from "react";
import { Film, Search } from "lucide-react";
import { PickerPages, usePickerPage } from "./PickerPage";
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
  const { q, find, offset, page, data, failed } = usePickerPage({
    ...(ownerPack || ownerFile ? { artwork: "1", ownerPack, ownerFile } : {}),
    ...(inPack ? { pack: ownerPack } : {}),
  });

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
        <label className="search-field">
          <Search />
          <input
            type="search"
            placeholder={artwork ? "Find images or videos" : "Find assets"}
            aria-label={artwork ? "Find images or videos" : "Find assets"}
            value={q}
            onChange={(event) => find(event.target.value)}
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
        {data && (
          <PickerPages matched={data.matched} offset={offset} page={page} />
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
