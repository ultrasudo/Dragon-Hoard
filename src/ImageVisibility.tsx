import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { saveImageSelection } from "./api";

export function ImageVisibility({
  paths,
  hide,
  library,
  changed,
}: {
  paths: Set<string>;
  hide: boolean;
  library: string;
  changed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await saveImageSelection(library, paths, hide);
      changed();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update visibility.",
      );
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="visibility"
        disabled={busy || !paths.size}
        onClick={toggle}
      >
        {hide ? <EyeOff /> : <Eye />}
        {hide
          ? "Mark preview-only"
          : paths.size === 1
            ? "Restore as asset"
            : "Restore as assets"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
