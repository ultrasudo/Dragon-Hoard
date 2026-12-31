import { Camera } from "lucide-react";
import { useState } from "react";
import { editPreview } from "./api";
import { maxPreviews } from "./limits";
import type { ModelView } from "./modelPreview";

export interface PreviewOwner {
  library: string;
  path: string;
  count: number;
  offline: boolean;
  changed: () => void;
}

export function SaveView({
  view,
  owner,
}: {
  view: ModelView;
  owner: PreviewOwner;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const reason = owner.offline
    ? "Reconnect the network drive to save a preview."
    : owner.count >= maxPreviews
      ? "Remove a preview to save another view."
      : "";
  async function save() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const file = await view.snapshot();
      const ids = await editPreview(
        owner.library,
        { path: owner.path },
        { action: "add", file, type: file.type },
      );
      setMessage("Preview saved (" + ids.length + ").");
      owner.changed();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not save this view.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="save-view" aria-busy={busy}>
      <button type="button" disabled={busy || !!reason} onClick={save}>
        <Camera /> {busy ? "Saving…" : "Save view as preview"}
      </button>
      {error ? (
        <small role="alert">{error}</small>
      ) : (
        (reason || message) && <small role="status">{reason || message}</small>
      )}
    </div>
  );
}
