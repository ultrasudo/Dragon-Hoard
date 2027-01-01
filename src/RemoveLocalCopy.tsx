import { useEffect, useState } from "react";
import { HardDrive, Search } from "lucide-react";
import type { Transfer } from "./transfer";

export function RemoveLocalCopy({
  library,
  path,
  preferred,
  start,
  close,
}: {
  library: string;
  path: string;
  preferred: string;
  start: (action: Transfer) => void;
  close: () => void;
}) {
  const [files, setFiles] = useState<string[]>();
  const [selected, select] = useState(preferred);
  const [all, setAll] = useState(false);
  const [query, search] = useState("");
  useEffect(() => {
    let cancelled = false;
    window.desktop
      ?.localCopies(library, path)
      .catch(() => [])
      .then((list) => {
        if (!cancelled) setFiles(list);
      });
    return () => {
      cancelled = true;
    };
  }, [library, path]);

  if (!files) return <p role="status">Checking local copies…</p>;
  if (!files.length)
    return (
      <p role="alert">
        No local files found. Refresh the library and try again.
      </p>
    );

  const term = query.trim().toLowerCase();
  const matches = term
    ? files.filter((file) => file.toLowerCase().includes(term))
    : files;
  const file = matches.includes(selected) ? selected : matches[0];
  // Bound the native menu even for large Unreal projects.
  const options = matches.slice(0, 100);
  if (file && !options.includes(file)) options.unshift(file);

  return (
    <>
      {files.length > 1 && (
        <>
          <div
            className="switch"
            role="group"
            aria-label="Remove from this computer"
          >
            <button aria-pressed={!all} onClick={() => setAll(false)}>
              One file
            </button>
            <button aria-pressed={all} onClick={() => setAll(true)}>
              Whole asset
            </button>
          </div>
          {!all && (
            <>
              {files.length > 12 && (
                <label className="search-field">
                  <Search />
                  <input
                    type="search"
                    aria-label="Search local files"
                    placeholder="Search local files…"
                    value={query}
                    onChange={(event) => search(event.target.value)}
                  />
                </label>
              )}
              <label className="field">
                Local file
                <select
                  value={file ?? ""}
                  disabled={!file}
                  onChange={(event) => select(event.target.value)}
                >
                  {!file && <option value="">No matching files</option>}
                  {options.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>
              {matches.length > options.length && (
                <p>
                  Showing {options.length} of {matches.length} matches. Search
                  to narrow the list.
                </p>
              )}
            </>
          )}
        </>
      )}
      {(all || file) && (
        <div className="local-removal">
          <HardDrive />
          <div>
            <small>
              {all
                ? "Remove all " + files.length + " local files for"
                : "Remove from this computer"}
            </small>
            <strong>{all ? path : file}</strong>
          </div>
        </div>
      )}
      <p>
        The originals stay on the network drive. You’ll need a connection to use
        these files again.
      </p>
      <footer>
        <button className="cancel" onClick={close}>
          Cancel
        </button>
        <button
          className="confirm-delete"
          disabled={!all && !file}
          onClick={() =>
            start(
              all ? { kind: "free", path } : { kind: "free-file", path, file },
            )
          }
        >
          {all ? "Remove all local copies" : "Remove local copy"}
        </button>
      </footer>
    </>
  );
}
