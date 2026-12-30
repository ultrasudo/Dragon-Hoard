import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { bytes } from "./api";
import { Dialog } from "./Dialog";

interface Props {
  library: { id: string; root: string };
  imported: (path: string) => void;
}

export function ImportAsset({ library, imported }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(
        "/api/import?" + new URLSearchParams({ name: name.trim() }),
        {
          method: "POST",
          headers: {
            "X-Hoard-Library": library.id,
            "Content-Type": "application/octet-stream",
          },
          body: file,
        },
      );
      if (!res.ok) {
        setError((await res.text()) || "Could not import this asset.");
        return;
      }
      imported((await res.json()).path);
      setFile(undefined);
    } catch {
      setError(
        "Could not complete the transfer. Check your connection and refresh the library.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Asset file"
        onChange={(e) => {
          const selected = e.target.files?.[0];
          if (selected) {
            setFile(selected);
            setName(selected.name);
            setError("");
          }
          e.target.value = "";
        }}
      />
      <button
        className="new-pack import-button"
        aria-label="Import asset"
        title="Import asset"
        onClick={() => input.current?.click()}
      >
        <Upload />
        <span>Import asset</span>
      </button>
      {file && (
        <Dialog
          title="Import asset"
          subtitle={file.name + " · " + bytes(file.size)}
          busy={busy}
          close={() => setFile(undefined)}
        >
          <p>
            Copy this file into the top level of <strong>{library.root}</strong>
            . The original stays where it is.
          </p>
          <label className="field">
            File name
            <input
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <footer>
            <button
              className="cancel"
              disabled={busy}
              onClick={() => setFile(undefined)}
            >
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy || !name.trim()}
              onClick={submit}
            >
              {busy ? "Importing…" : "Import"}
            </button>
          </footer>
        </Dialog>
      )}
    </>
  );
}
