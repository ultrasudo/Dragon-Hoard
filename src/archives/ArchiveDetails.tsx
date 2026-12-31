import { FolderOutput } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { bytes } from "../api";
import { Dialog } from "../Dialog";
import type { ArchiveSummary } from "./reader";
import "./archive.css";

interface Props {
  path: string;
  library: string;
  offline: boolean;
  readOnly: boolean;
  cached?: ArchiveSummary;
  indexed?: (summary?: ArchiveSummary) => void;
  openPack: (id: string) => void;
}

function count(value: number, label: string) {
  return value + " " + label + (value === 1 ? "" : "s");
}

export function ArchiveDetails({
  path,
  library,
  offline,
  readOnly,
  cached,
  indexed,
  openPack,
}: Props) {
  const url = "/api/archive?" + new URLSearchParams({ id: library, path });
  const [summary, setSummary] = useState(cached);
  const [error, setError] = useState("");
  const [show, setShow] = useState(false);
  const [revision, retry] = useState(0);
  const version = cached?.version;
  const notify = useEffectEvent((result?: ArchiveSummary) => indexed?.(result));
  useEffect(() => {
    const controller = new AbortController();
    async function inspect() {
      setError("");
      try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error(await response.text());
        const result: ArchiveSummary = await response.json();
        if (controller.signal.aborted) return;
        setSummary(result);
        if (result.version !== version) notify(result);
      } catch (reason) {
        if (controller.signal.aborted) return;
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not read this archive.",
        );
        if (version) notify();
      }
    }
    if (!offline) void inspect();
    return () => controller.abort();
  }, [url, version, offline, revision]);

  if (error)
    return (
      <section className="archive-details">
        <p role="alert">{error}</p>
        <button className="cancel" onClick={() => retry(revision + 1)}>
          Retry inspection
        </button>
      </section>
    );
  if (!summary)
    return (
      <p role="status">
        {offline
          ? "Reconnect to inspect this archive."
          : "Checking archive contents…"}
      </p>
    );
  const project = summary.projects > 0;
  const content = !!(summary.assets || summary.maps);
  return (
    <section className="archive-details">
      <strong>
        {project
          ? summary.projects === 1
            ? "Unreal Engine project"
            : count(summary.projects, "Unreal project")
          : content
            ? "Unreal Engine content"
            : "Archive contents"}
      </strong>
      {summary.project && <small>{summary.project}</small>}
      <p>
        {count(summary.count, "file")} · {bytes(summary.bytes)} unpacked
      </p>
      {content && (
        <p>
          {count(summary.assets, "asset")} · {count(summary.maps, "map")}
        </p>
      )}
      <button
        className="primary"
        disabled={offline || readOnly}
        onClick={() => setShow(true)}
      >
        <FolderOutput />{" "}
        {project
          ? "Extract project"
          : content
            ? "Extract content"
            : "Extract archive"}
      </button>
      {show && (
        <ExtractArchive
          name={path.split("/").pop()!}
          url={url}
          library={library}
          summary={summary}
          openPack={openPack}
          close={() => setShow(false)}
        />
      )}
    </section>
  );
}

function ExtractArchive({
  name,
  url,
  library,
  summary,
  openPack,
  close,
}: Pick<Props, "library" | "openPack"> & {
  name: string;
  url: string;
  summary: ArchiveSummary;
  close: () => void;
}) {
  const [folder, setFolder] = useState(
    name.replace(/\.[^.]*$/, "").slice(0, 90) + " extracted",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function extract() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Hoard-Library": library,
        },
        body: JSON.stringify({ name: folder, version: summary.version }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await response.text());
      const result = await response.json();
      openPack(result.pack);
    } catch (reason) {
      if (controller.signal.aborted) close();
      else
        setError(
          reason instanceof Error ? reason.message : "Extraction failed.",
        );
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Extract to a new pack"
      subtitle={name}
      busy={busy}
      close={close}
    >
      <label className="field">
        New folder in the library
        <input
          disabled={busy}
          value={folder}
          maxLength={100}
          onChange={(event) => setFolder(event.target.value)}
        />
      </label>
      <p>
        Extract {count(summary.count, "file")} ({bytes(summary.bytes)}) with
        their original folder paths. The archive stays in your library.
      </p>
      {summary.skipped > 0 && (
        <p>Skipping {count(summary.skipped, "hidden or metadata file")}.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        {busy && <small role="status">Extracting files…</small>}
        <button
          className="cancel"
          onClick={() => (busy ? pending.current?.abort() : close())}
        >
          Cancel
        </button>
        {!busy && (
          <button
            className="primary"
            disabled={!folder.trim()}
            onClick={extract}
          >
            Extract pack
          </button>
        )}
      </footer>
    </Dialog>
  );
}
