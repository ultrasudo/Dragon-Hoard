import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Box,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  File,
  FileImage,
  FileAudio,
  FileVideo,
  FileText,
  Archive,
  Layers,
  LayoutGrid,
  List,
  RefreshCw,
  Search,
  HardDrive,
  Server,
  ArrowUp,
  X,
} from "lucide-react";
import { FolderTree } from "./FolderTree";
import { useListing } from "./useListing";
import type { Entry } from "./library";
import { extension, mediaType } from "./formats";
import { Inspector } from "./Inspector";
import "./style.css";

function iconFor(entry: Entry) {
  if (entry.folder) return Folder;
  const ext = extension(entry.name);
  if (["glb", "gltf", "obj", "fbx", "blend", "stl"].includes(ext)) return Box;
  if (["zip", "rar", "7z", "tar"].includes(ext)) return Archive;
  switch (mediaType(entry.name).split("/")[0]) {
    case "audio":
      return FileAudio;
    case "video":
      return FileVideo;
    case "image":
      return FileImage;
    case "text":
      return FileText;
    default:
      return File;
  }
}

function App() {
  const [path, setPath] = useState("");
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [selected, select] = useState<Entry>();
  const [grid, setGrid] = useState(true);
  const [limit, setLimit] = useState(120);
  const [root, setRoot] = useState("");
  const [pickerError, setPickerError] = useState(false);
  const { data, error } = useListing(path, query, revision);
  useEffect(() => {
    if (data) setRoot(data.root);
  }, [data]);
  function go(next: string) {
    setPath(next);
    setQuery("");
    select(undefined);
    setLimit(120);
  }
  function reload() {
    select(undefined);
    setRevision((v) => v + 1);
  }
  async function choose() {
    setPickerError(false);
    try {
      if (await window.desktop?.choose()) {
        go("");
        reload();
      }
    } catch {
      setPickerError(true);
    }
  }
  const parts = path ? path.split("/") : [];
  const nav = { current: path, go, revision };
  const openButton = (
    <button className="primary" onClick={choose}>
      <FolderPlus />
      Open folder
    </button>
  );
  return (
    <>
      <nav>
        <header>
          <Layers className="logo" />
          Dragon Hoard
        </header>
        <div className="device">
          {window.desktop ? <HardDrive /> : <Server />}
          {window.desktop ? "This computer" : "Library server"}
        </div>
        {window.desktop && openButton}
        {pickerError && <p>Could not open this folder.</p>}
        <h4>Folders</h4>
        {root && (
          <div className="tree">
            <button
              className={"root " + (!path ? "active" : "")}
              onClick={() => go("")}
            >
              <FolderOpen />
              <span>{root}</span>
            </button>
            <FolderTree key={revision} path="" nav={nav} />
          </div>
        )}
      </nav>
      <main>
        <header>
          <button
            title="Up one folder"
            disabled={!path}
            onClick={() => go(parts.slice(0, -1).join("/"))}
          >
            <ArrowUp />
          </button>
          <div className="crumbs">
            <button onClick={() => go("")}>{root || "Library"}</button>
            {parts.map((part, i) => (
              <button
                key={i}
                onClick={() => go(parts.slice(0, i + 1).join("/"))}
              >
                <ChevronRight />
                {part}
              </button>
            ))}
          </div>
          <button title="Refresh" onClick={reload}>
            <RefreshCw />
          </button>
        </header>
        {data === null ? (
          <section className="empty">
            <FolderOpen />
            <h2>Open your asset library</h2>
            <p>Choose a folder to browse its files in place.</p>
            {openButton}
          </section>
        ) : (
          <>
            <div className="toolbar">
              <label>
                <Search />
                <input
                  placeholder="Search this folder and subfolders"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    select(undefined);
                    setLimit(120);
                  }}
                />
                {query && (
                  <button aria-label="Clear search" onClick={() => go(path)}>
                    <X />
                  </button>
                )}
              </label>
              <button
                title="Grid"
                className={grid ? "active" : ""}
                onClick={() => setGrid(true)}
              >
                <LayoutGrid />
              </button>
              <button
                title="List"
                className={!grid ? "active" : ""}
                onClick={() => setGrid(false)}
              >
                <List />
              </button>
            </div>
            {error ? (
              <p role="alert">{error}</p>
            ) : !data ? (
              <p>Reading folders…</p>
            ) : (
              <section className="results" key={path + ":" + query}>
                <div className="summary">
                  {data.entries.length}
                  {data.truncated ? "+" : ""}{" "}
                  {data.entries.length === 1 ? "item" : "items"}{" "}
                  {data.truncated && " · Refine your search to see more"}
                  {data.skipped > 0 &&
                    " · " + data.skipped + " folders unavailable"}
                </div>
                {!data.entries.length && (
                  <p>
                    {query
                      ? "No matching files or folders."
                      : "This folder is empty."}
                  </p>
                )}
                <div className={grid ? "grid" : "list"}>
                  {data.entries.slice(0, limit).map((entry) => {
                    const Icon = iconFor(entry);
                    return (
                      <button
                        key={entry.path}
                        title={entry.path}
                        className={
                          "item " +
                          (entry.folder ? "folder " : "") +
                          (selected?.path === entry.path ? "selected" : "")
                        }
                        onClick={() =>
                          entry.folder ? go(entry.path) : select(entry)
                        }
                      >
                        <Icon />
                        <span>{entry.name}</span>
                        <small>
                          {query
                            ? entry.path
                            : entry.folder
                              ? "Folder"
                              : extension(entry.name).toUpperCase() || "File"}
                        </small>
                      </button>
                    );
                  })}
                </div>
                {limit < data.entries.length && (
                  <button onClick={() => setLimit(limit + 120)}>
                    Show more
                  </button>
                )}
              </section>
            )}
          </>
        )}
      </main>
      {selected && (
        <Inspector
          key={selected.path}
          entry={selected}
          close={() => select(undefined)}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
