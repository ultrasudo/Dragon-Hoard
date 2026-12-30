import { saveImageSelection } from "./api";
import { AssetPicker } from "./AssetPicker";
import { useRef, useState } from "react";
import { ImagePlus, Star, Trash2, LibraryBig } from "lucide-react";
import { Dialog } from "./Dialog";
import {
  maxPreviews,
  previewTypes,
  maxUploadBytes,
  previewUrl,
  type PreviewTarget,
} from "./artwork";

export interface PreviewSelection {
  target: PreviewTarget;
  name: string;
  previews: string[];
}
interface Props extends PreviewSelection {
  library: string;
  close: () => void;
  update: (ids: string[]) => void;
}

export function PreviewDialog({
  target,
  name,
  previews,
  library,
  close,
  update,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [ids, setIds] = useState(previews);
  const [current, setCurrent] = useState(previews[0]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [picking, setPicking] = useState(false);
  const [paths, setPaths] = useState(new Set<string>());
  const [hide, setHide] = useState(false);
  const [removing, setRemoving] = useState(false);
  function choose(id: string) {
    setCurrent(id);
    setRemoving(false);
  }
  function stopPicking() {
    setPicking(false);
    setPaths(new Set());
    setHide(false);
    setMessage("");
  }
  async function edit(
    action: "add" | "library" | "remove" | "cover",
    files?: File[],
  ) {
    if (files && files.length + ids.length > maxPreviews) {
      setMessage("You can add up to " + maxPreviews + " preview images.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      if (action === "library") {
        const res = await saveImageSelection(library, paths, hide, target);
        const next: string[] = await res.json();
        setIds(next);
        choose(next[next.length - paths.size]);
        update(next);
        stopPicking();
        return;
      }
      for (const file of files ?? [undefined]) {
        if (file && file.size > maxUploadBytes)
          throw new Error("Choose images up to 12 MB each.");
        const params = new URLSearchParams({ ...target, action });
        if (!file) params.set("image", current);
        const res = await fetch("/api/previews?" + params, {
          method: "POST",
          headers: { "X-Hoard-Library": library },
          body: file,
        });
        if (!res.ok)
          throw new Error((await res.text()) || "Could not update previews.");
        const next: string[] = await res.json();
        setIds(next);
        choose(file ? next[next.length - 1] : next[0]);
        update(next);
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not update previews.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog title="Preview images" subtitle={name} close={close} busy={busy}>
      <div className="artwork-editor">
        <p>
          {picking
            ? "Choose PNG, JPEG or WebP images up to 12 MB each." +
              (ids.length ? "" : " The first selection becomes the cover.")
            : "pack" in target
              ? "Audio files inherit the pack cover unless they have their own preview."
              : "The cover takes priority over any existing artwork for this file."}
        </p>
        {picking ? (
          <fieldset disabled={busy}>
            <AssetPicker
              paths={paths}
              onChange={setPaths}
              artwork={{ target, limit: maxPreviews - ids.length }}
            />
            <label className="hide-option">
              <input
                type="checkbox"
                checked={hide}
                onChange={(event) => setHide(event.target.checked)}
              />
              Mark selected images as preview-only
            </label>
            <p className="hide-hint">
              Hide originals from the asset library. Restore them anytime in
              Preview only.
            </p>
          </fieldset>
        ) : (
          <>
            {current && (
              <>
                <div className="featured">
                  <img alt="Selected preview" src={previewUrl(current)} />
                </div>
                <div className="strip">
                  {ids.map((id, i) => (
                    <button
                      key={id}
                      aria-label={"Preview " + (i + 1)}
                      aria-pressed={id === current}
                      disabled={busy}
                      onClick={() => choose(id)}
                    >
                      <img alt="" src={previewUrl(id, true)} />
                      {!i && <Star />}
                    </button>
                  ))}
                </div>
                <div className="preview-actions">
                  <button
                    disabled={busy || current === ids[0]}
                    onClick={() => edit("cover")}
                  >
                    <Star />
                    {current === ids[0] ? "Cover image" : "Set as cover"}
                  </button>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={() =>
                      removing ? edit("remove") : setRemoving(true)
                    }
                  >
                    <Trash2 />
                    {removing ? "Confirm removal" : "Remove"}
                  </button>
                </div>
              </>
            )}
            <input
              hidden
              ref={input}
              aria-label="Preview files"
              type="file"
              multiple
              accept={previewTypes.join(",")}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (files.length) void edit("add", files);
                e.target.value = "";
              }}
            />
            <button
              disabled={busy || ids.length >= maxPreviews}
              className="upload"
              onClick={() => input.current?.click()}
            >
              <ImagePlus />
              {busy ? "Saving…" : "Add images"}
              <small>
                PNG, JPEG or WebP · 12 MB each · {ids.length}/{maxPreviews}
              </small>
            </button>
            <button
              className="pick-library"
              disabled={busy || ids.length >= maxPreviews}
              onClick={() => {
                setMessage("");
                setPicking(true);
              }}
            >
              <LibraryBig />
              Choose from library
            </button>
          </>
        )}
        {message && <p role="alert">{message}</p>}
      </div>
      <footer>
        {picking ? (
          <>
            <button disabled={busy} onClick={stopPicking}>
              Back to previews
            </button>
            <button
              className="primary cancel"
              disabled={busy || !paths.size}
              onClick={() => edit("library")}
            >
              {busy
                ? "Saving…"
                : paths.size === 1
                  ? "Add 1 preview"
                  : "Add " + paths.size + " previews"}
            </button>
          </>
        ) : (
          <button className="primary cancel" disabled={busy} onClick={close}>
            Done
          </button>
        )}
      </footer>
    </Dialog>
  );
}
