import { useEffect, useRef, useState } from "react";
import { Dialog } from "../Dialog";

interface Props {
  name: string;
  library: string;
  version: string;
  url: string;
  selected: Set<string>;
  total: number;
  close: () => void;
  openPack: (id: string) => void;
}

export function ExtractDialog({
  name,
  library,
  url,
  version,
  selected,
  total,
  close,
  openPack,
}: Props) {
  const [packName, setPackName] = useState(
    name
      .replace(/\.unitypackage$/i, "")
      .trim()
      .slice(0, 100),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const count = selected.size || total;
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
        body: JSON.stringify({
          name: packName,
          version,
          guids: selected.size ? [...selected] : undefined,
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(await response.text());
      const { pack } = await response.json();
      openPack(pack);
    } catch (reason) {
      if (controller.signal.aborted) close();
      else
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not extract this package.",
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
        Pack name
        <input
          value={packName}
          maxLength={100}
          disabled={busy}
          onChange={(event) => setPackName(event.target.value)}
        />
      </label>
      <p>
        Save {count} {count === 1 ? "file" : "files"} and included Unity
        metadata in a new folder with this name at the library root. The package
        stays intact.
      </p>
      {count < total && (
        <p>
          Dependencies are not selected automatically. Include any materials,
          textures or scripts the selected files need.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        {busy ? (
          <>
            <small role="status">Extracting files…</small>
            <button className="cancel" onClick={() => pending.current?.abort()}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="cancel" onClick={close}>
              Back
            </button>
            <button
              className="primary"
              disabled={!packName.trim()}
              onClick={extract}
            >
              Extract pack
            </button>
          </>
        )}
      </footer>
    </Dialog>
  );
}
