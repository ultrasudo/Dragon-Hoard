import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  File,
  PackageOpen,
  Search,
} from "lucide-react";
import { bytes } from "../api";
import { assetArt, unityUrl } from "../artwork";
import type { Asset } from "../catalog";
import { ExtractDialog } from "./ExtractDialog";
import { Dialog } from "../Dialog";
import { extension } from "../formats";
import type { UnityManifest } from "./package";
import "./unity.css";

interface PackageProps {
  library: string;
  offline: boolean;
  synology: boolean;
  openPack: (id: string) => void;
}

interface Props extends PackageProps {
  entry: Asset;
  indexed: () => void;
}

export function UnityPreview({
  entry,
  library,
  indexed,
  offline,
  synology,
  openPack,
}: Props) {
  const [manifest, setManifest] = useState<UnityManifest>();
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const url = unityUrl(library, entry.path);
  const known = useRef(entry.unity?.version);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(await response.text());
        const data: UnityManifest = await response.json();
        if (controller.signal.aborted) return;
        setManifest(data);
        if (known.current !== data.version) indexed();
      } catch (reason) {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error
              ? reason.message
              : "Cannot inspect this Unity package.",
          );
      }
    }
    void load();
    return () => controller.abort();
  }, [url, indexed]);

  const cover = assetArt(entry);
  const count = manifest?.items.filter((item) => !item.folder).length ?? 0;
  return (
    <div className="unity-peek">
      {cover ? <img src={cover} alt="Package artwork" /> : <PackageOpen />}
      {error ? (
        <p role="alert">{error}</p>
      ) : !manifest ? (
        <p role="status">Reading Unity package…</p>
      ) : (
        <>
          <small>
            {count} {count === 1 ? "file" : "files"} · Unity package
          </small>
          <button onClick={() => setOpen(true)}>
            <PackageOpen />
            Browse package
          </button>
          {open && (
            <PackageBrowser
              name={entry.name}
              extraction={{
                offline,
                synology,
                library,
                openPack,
                url,
                version: manifest.version,
              }}
              items={manifest.items}
              preview={(guid) =>
                url + "&version=" + manifest.version + "&preview=" + guid
              }
              close={() => setOpen(false)}
            />
          )}
        </>
      )}
    </div>
  );
}

const pageSize = 40;

export function PackageBrowser({
  name,
  items,
  preview,
  extraction,
  close,
}: {
  name: string;
  items: UnityManifest["items"];
  preview: (guid: string) => string;
  extraction?: PackageProps & { url: string; version: string };
  close: () => void;
}) {
  const offline = !extraction || extraction.offline;
  const [query, search] = useState("");
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState("");
  const [selected, setSelected] = useState(new Set<string>());
  const [confirm, setConfirm] = useState(false);
  const files = useMemo(() => items.filter((item) => !item.folder), [items]);
  const term = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      term
        ? files.filter((item) => item.path.toLowerCase().includes(term))
        : files,
    [files, term],
  );
  function toggle(guid: string) {
    const next = new Set(selected);
    if (!next.delete(guid)) next.add(guid);
    setSelected(next);
  }
  const pages = Math.ceil(matches.length / pageSize);
  return (
    <Dialog title="Package contents" subtitle={name} close={close} busy={false}>
      <div className="unity-browser">
        <label className="search-field">
          <Search />
          <input
            type="search"
            aria-label="Search package"
            placeholder="Search filenames, paths or extensions"
            value={query}
            onChange={(event) => {
              search(event.target.value);
              setPage(0);
            }}
          />
        </label>
        <div className="unity-totals">
          <small>
            {matches.length} of {files.length} files ·{" "}
            {bytes(matches.reduce((sum, file) => sum + file.size, 0))}
          </small>
          {!offline && term && matches.length > 0 && (
            <button
              className="unity-matches"
              onClick={() => {
                const next = new Set(selected);
                for (const item of matches) next.add(item.guid);
                setSelected(next);
              }}
            >
              Select matches
            </button>
          )}
          {pages > 1 && (
            <div className="pages">
              <button
                disabled={!page}
                aria-label="Previous files"
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </button>
              {page + 1} / {pages}
              <button
                disabled={page + 1 >= pages}
                aria-label="Next files"
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
        <div className="unity-files" key={query + ":" + page}>
          {!matches.length && <p>No matching files.</p>}
          {matches.slice(page * pageSize, (page + 1) * pageSize).map((item) => {
            const basename = item.path.split("/").pop()!;
            const src = item.preview ? preview(item.guid) : "";
            return (
              <div key={item.guid} className="unity-file">
                {!offline && (
                  <input
                    id={"unity-" + item.guid}
                    type="checkbox"
                    aria-label={item.path}
                    checked={selected.has(item.guid)}
                    onChange={() => toggle(item.guid)}
                  />
                )}
                {item.preview ? (
                  <button
                    className="unity-thumb"
                    aria-label={"Preview " + item.path}
                    onClick={() => setZoom(src)}
                  >
                    <img alt="" src={src} loading="lazy" />
                  </button>
                ) : (
                  <div className="unity-thumb">
                    <File />
                    <small>{extension(basename).toUpperCase()}</small>
                  </div>
                )}
                <label className="unity-name" htmlFor={"unity-" + item.guid}>
                  <strong>{basename}</strong>
                  <small>{item.path.slice(0, -basename.length) || "/"}</small>
                </label>
                <small>{bytes(item.size)}</small>
              </div>
            );
          })}
        </div>
        {zoom && (
          <Dialog
            title="Embedded preview"
            close={() => setZoom("")}
            busy={false}
          >
            <img
              className="unity-zoom"
              alt="Embedded Unity preview"
              src={zoom}
            />
          </Dialog>
        )}
      </div>
      <footer>
        {!extraction ? (
          <small>Preview before import</small>
        ) : offline ? (
          <small>
            {extraction.synology
              ? "Use a mounted drive to extract files."
              : "Reconnect the drive to extract files."}
          </small>
        ) : (
          selected.size > 0 && (
            <button onClick={() => setSelected(new Set())}>
              Clear selection
            </button>
          )
        )}
        <button className="cancel" onClick={close}>
          Done
        </button>
        {!offline && (
          <button className="primary" onClick={() => setConfirm(true)}>
            <PackageOpen />
            {selected.size
              ? "Extract selected (" + selected.size + ")"
              : "Extract all (" + files.length + ")"}
          </button>
        )}
      </footer>
      {confirm && extraction && (
        <ExtractDialog
          name={name}
          library={extraction.library}
          url={extraction.url}
          version={extraction.version}
          selected={selected}
          total={files.length}
          close={() => setConfirm(false)}
          openPack={extraction.openPack}
        />
      )}
    </Dialog>
  );
}
