import { useEffect, useRef, useState } from "react";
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
import { Dialog } from "../Dialog";
import { extension } from "../formats";
import type { UnityManifest } from "./package";
import "./unity.css";

interface Props {
  entry: Asset;
  library: string;
  indexed: () => void;
}

export function UnityPreview({ entry, library, indexed }: Props) {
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
              manifest={manifest}
              url={url}
              close={() => setOpen(false)}
            />
          )}
        </>
      )}
    </div>
  );
}

const pageSize = 40;

function PackageBrowser({
  name,
  manifest,
  url,
  close,
}: {
  name: string;
  manifest: UnityManifest;
  url: string;
  close: () => void;
}) {
  const [query, search] = useState("");
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState("");
  const files = manifest.items.filter((item) => !item.folder);
  const term = query.trim().toLowerCase();
  const matches = files.filter((item) =>
    item.path.toLowerCase().includes(term),
  );
  const pages = Math.ceil(matches.length / pageSize);
  return (
    <Dialog title="Package contents" subtitle={name} close={close} busy={false}>
      <div className="unity-browser">
        <label>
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
            const src =
              url + "&version=" + manifest.version + "&preview=" + item.guid;
            return (
              <div key={item.guid} className="unity-file">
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
                <div className="unity-name">
                  <strong>{basename}</strong>
                  <small>{item.path.slice(0, -basename.length) || "/"}</small>
                </div>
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
        <button className="cancel primary" onClick={close}>
          Done
        </button>
      </footer>
    </Dialog>
  );
}
