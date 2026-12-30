import { createContext, useContext, useState, type ReactNode } from "react";
import { ExternalLink, Save } from "lucide-react";
import {
  creatorLimit,
  metadataSuffix,
  sourceLimit,
  sourceLink,
  type AssetDetails,
  type MetadataStorage,
} from "./assetDetails";
import type { Asset } from "./catalog";

const messages: Record<MetadataStorage, string> = {
  none: "Save the source, creator and tags in a JSON file beside this asset.",
  synced: "Saved in the catalog and beside this asset.",
  missing:
    "The metadata file is missing. Save again to recreate it from the catalog.",
  catalog:
    "Saved in the catalog only. Check folder write access and save again.",
  unreadable:
    "The metadata file could not be read. Check the file and refresh the library.",
  conflict:
    "Saved in the catalog only. Another writer or a changed file prevented syncing. Compare both copies before retrying.",
};

// Session drafts survive inspector changes without persisting uncommitted
// metadata in the library or mixing identical paths from different roots.
function useDraftStore() {
  const [drafts, setDrafts] = useState(new Map<string, AssetDetails>());
  return { drafts, setDrafts };
}
const DraftContext = createContext<ReturnType<typeof useDraftStore> | null>(
  null,
);
export function MetadataDrafts({ children }: { children: ReactNode }) {
  const store = useDraftStore();
  return (
    <DraftContext.Provider value={store}>{children}</DraftContext.Provider>
  );
}

export function MetadataEditor({
  entry,
  library,
  saved,
}: {
  entry: Asset;
  library: string;
  saved: (details: AssetDetails) => void;
}) {
  const { drafts, setDrafts } = useContext(DraftContext)!;
  const key = library + "/" + entry.path;
  const draft = drafts.get(key);
  function setDraft(next?: AssetDetails) {
    setDrafts((current) => {
      // An older save finishing in the background must not discard a newer edit.
      if (!next && current.get(key) !== draft) return current;
      const updated = new Map(current);
      if (
        next &&
        (next.source !== entry.details.source ||
          next.creator !== entry.details.creator)
      )
        updated.set(key, next);
      else updated.delete(key);
      return updated;
    });
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { details } = entry;
  const fields = draft ?? details;
  const link = sourceLink(fields.source);
  const dirty = !!draft;
  const { storage } = details;
  const canSave =
    dirty ||
    (storage !== "synced" && (storage !== "none" || entry.tags.length > 0));

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        "/api/metadata?" + new URLSearchParams({ path: entry.path }),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: library,
            source: fields.source,
            creator: fields.creator,
            revision: fields.revision,
          }),
        },
      );
      if (!res.ok) {
        setError((await res.text()) || "Could not save metadata.");
        return;
      }
      saved(await res.json());
      setDraft(undefined);
    } catch {
      setError("Could not save metadata. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="metadata"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !busy) void submit();
      }}
    >
      <h4>Metadata</h4>
      <label className="field">
        Publisher / creator
        <input
          value={fields.creator}
          maxLength={creatorLimit}
          disabled={busy}
          placeholder="Studio or artist"
          onChange={(event) =>
            setDraft({ ...fields, creator: event.target.value })
          }
        />
      </label>
      <div className="source-field">
        <label className="field">
          Source
          <input
            value={fields.source}
            maxLength={sourceLimit}
            disabled={busy}
            placeholder="URL or store name"
            onChange={(event) =>
              setDraft({ ...fields, source: event.target.value })
            }
          />
        </label>
        {link && (
          <a
            href={link}
            aria-label="Open source in browser"
            title={link}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!window.desktop) return;
              e.preventDefault();
              window.desktop
                .openSource(link)
                .catch(() =>
                  setError("Could not open the source in your browser."),
                );
            }}
          >
            <ExternalLink />
          </a>
        )}
      </div>
      <div className="metadata-actions">
        <button type="submit" disabled={!canSave || busy}>
          <Save />
          {busy ? "Saving…" : "Save metadata"}
        </button>
        {dirty && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDraft(undefined);
              setError("");
            }}
          >
            Cancel
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      <p
        role="status"
        className={
          !dirty && (storage === "none" || storage === "synced")
            ? ""
            : "warning"
        }
      >
        {busy
          ? "Saving metadata…"
          : dirty
            ? "Unsaved changes. This draft stays available while the library app is open."
            : messages[storage]}
        {!dirty && storage !== "none" && storage !== "catalog" && (
          <code>{entry.name + metadataSuffix}</code>
        )}
      </p>
    </form>
  );
}
