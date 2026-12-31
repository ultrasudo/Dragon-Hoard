import { createContext, useContext, useState, type ReactNode } from "react";
import { CreditFields } from "./CreditFields";
import { LicenseField } from "./LicensePicker";
import { saveMetadata } from "./api";
import { UploadBar } from "./UploadBar";
import type { UploadProgress } from "./upload";
import type { SavedLicense } from "./assetFiles";
import { Save } from "lucide-react";
import {
  metadataSuffix,
  type AssetDetails,
  type Credits,
  type MetadataStorage,
} from "./assetDetails";
import type { Asset } from "./catalog";

const messages: Record<MetadataStorage, string> = {
  none: "Save credits, license and tags in a JSON file beside this asset.",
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

const creditKeys = ["creator", "source", "license"] as const;
type Draft = Partial<
  Record<keyof Credits, { original: string; value: string }>
> & {
  attachment?: {
    file: File | SavedLicense;
    revision: number;
    suggestion?: string;
  };
};

// Session drafts survive inspector changes without persisting uncommitted
// metadata in the library or mixing identical paths from different roots.
function useDraftStore() {
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  return { drafts, setDrafts };
}
const DraftContext = createContext<ReturnType<typeof useDraftStore> | null>(
  null,
);
export function useHasDrafts() {
  return !!useContext(DraftContext)?.drafts.size;
}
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
  const inherited = entry.hdri?.inheritedLicense;
  const details = inherited ? { ...entry.details, license: "" } : entry.details;
  // Keep changes to other fields and the new revision after a NAS rescan.
  const fields = { ...details };
  const conflicts = [];
  for (const name of creditKeys) {
    const edit = draft?.[name];
    if (!edit) continue;
    fields[name] = edit.value;
    if (details[name] !== edit.original && details[name] !== edit.value)
      conflicts.push(name);
  }
  const attachment = draft?.attachment;
  if (attachment && attachment.revision !== details.revision)
    conflicts.push("license file or metadata");

  function setDraft(next?: Credits, selected?: Draft["attachment"] | null) {
    setDrafts((current) => {
      // An older save finishing in the background must not discard a newer edit.
      if (!next && current.get(key) !== draft) return current;
      const updated = new Map(current);
      const edits: Draft = next ? { ...draft } : {};
      if (next) {
        if (selected === null) delete edits.attachment;
        else if (selected) edits.attachment = selected;
        for (const name of creditKeys) {
          if (next[name] === fields[name]) continue;
          if (next[name] === details[name]) delete edits[name];
          else
            edits[name] = {
              original: draft?.[name]?.original ?? details[name],
              value: next[name],
            };
        }
      }
      if (Object.keys(edits).length) updated.set(key, edits);
      else updated.delete(key);
      return updated;
    });
  }
  const [error, setError] = useState("");
  function chooseLicense(file?: File | SavedLicense) {
    setError("");
    if (!file) {
      const license =
        attachment?.suggestion === fields.license ? "" : fields.license;
      setDraft({ ...fields, license }, null);
      return;
    }
    const suggestion =
      !fields.license.trim() && "asset" in file ? file.license : undefined;
    setDraft(
      { ...fields, license: suggestion || fields.license },
      { file, revision: details.revision, suggestion },
    );
  }

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<UploadProgress>();
  const dirty = !!draft;
  const { storage } = details;
  const canSave =
    !conflicts.length &&
    (dirty ||
      (storage !== "synced" && (storage !== "none" || entry.tags.length > 0)));

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const res = await saveMetadata(
        library,
        entry.path,
        fields,
        attachment?.file,
        setProgress,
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
      setProgress(undefined);
      setBusy(false);
    }
  }

  return (
    <form
      className="metadata"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !busy) void submit();
      }}
    >
      <h4>Metadata</h4>
      <CreditFields
        fields={fields}
        disabled={busy}
        change={setDraft}
        onError={setError}
      />
      {inherited &&
        !attachment &&
        !fields.license &&
        (entry.details.license || entry.files?.licenseFile) && (
          <p className="inherited-license">
            Using the model’s license
            <code>
              {[
                entry.details.license,
                entry.files?.licenseFile?.split("/").pop(),
              ]
                .filter(Boolean)
                .join(" · ")}
            </code>
          </p>
        )}
      <LicenseField
        library={library}
        file={attachment?.file}
        attached={inherited ? undefined : entry.files?.licenseFile}
        choose={chooseLicense}
        disabled={busy}
      />
      {progress && <UploadBar progress={progress} />}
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
      {conflicts.length > 0 && (
        <p role="alert">
          The saved {conflicts.join(", ")} changed. Copy your edits and click
          Cancel to load the saved values.
        </p>
      )}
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
