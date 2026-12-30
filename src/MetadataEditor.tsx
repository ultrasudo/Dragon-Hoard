import { useState } from "react";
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

export function MetadataEditor({
  entry,
  library,
  saved,
}: {
  entry: Asset;
  library: string;
  saved: (details: AssetDetails) => void;
}) {
  const [draft, setDraft] = useState<AssetDetails>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { details } = entry;
  const fields = draft ?? details;
  const link = sourceLink(fields.source);
  const dirty =
    fields.source !== details.source || fields.creator !== details.creator;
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
        className={storage === "none" || storage === "synced" ? "" : "warning"}
      >
        {messages[storage]}
        {storage !== "none" && storage !== "catalog" && (
          <code>{entry.name + metadataSuffix}</code>
        )}
      </p>
    </form>
  );
}
