import { maxPreviews, maxUploadBytes, imageLimit } from "./limits";
import { saveImageSelection } from "./api";
import { PreviewGallery } from "./PreviewGallery";
import { AssetPicker } from "./AssetPicker";
import { useRef, useState } from "react";
import { ImagePlus, Star, Trash2, LibraryBig } from "lucide-react";
import { Dialog } from "./Dialog";
import { previewTypes, type PreviewTarget } from "./artwork";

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
      setMessage(
        `Choose up to ${maxPreviews - ids.length} more images (${maxPreviews} total).`,
      );
      return;
    }
    let saved: string[] | undefined;
    setBusy(true);
    setMessage("");
    try {
      if (action === "library") {
        const res = await saveImageSelection(library, paths, hide, target);
        saved = (await res.json()) as string[];
        setIds(saved);
        choose(saved[saved.length - paths.size]);
        stopPicking();
        return;
      }
      for (const file of files ?? [undefined]) {
        if (file && file.size > maxUploadBytes)
          throw new Error(`Choose images up to ${imageLimit} each.`);
        const params = new URLSearchParams({ ...target, action });
        if (!file) params.set("image", current);
        const res = await fetch("/api/previews?" + params, {
          method: "POST",
          headers: { "X-Hoard-Library": library },
          body: file,
        });
        if (!res.ok)
          throw new Error((await res.text()) || "Could not update previews.");
        saved = (await res.json()) as string[];
        setIds(saved);
        if (file) choose(saved[saved.length - 1]);
        else if (action === "remove")
          choose(saved[ids.indexOf(current)] ?? saved[saved.length - 1]);
        else choose(saved[0]);
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not update previews.",
      );
    } finally {
      // Refresh the gallery once, including successful uploads before an error.
      if (saved) update(saved);
      setBusy(false);
    }
  }
  return (
    <Dialog title="Preview images" subtitle={name} close={close} busy={busy}>
      <div className="artwork-editor">
        <p>
          {picking
            ? `Choose PNG, JPEG or WebP images up to ${imageLimit} each.` +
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
                <PreviewGallery
                  ids={ids}
                  current={current}
                  busy={busy}
                  choose={choose}
                />
                <div className="preview-actions">
                  <button
                    disabled={busy || current === ids[0]}
                    onClick={() => edit("cover")}
                  >
                    <Star />
                    {current === ids[0] ? "Cover image" : "Set as cover"}
                  </button>
                  {ids.length > 1 && (
                    <small aria-live="polite">
                      {ids.indexOf(current) + 1} / {ids.length}
                    </small>
                  )}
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
                PNG, JPEG or WebP · {imageLimit} each · {ids.length}/
                {maxPreviews}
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
