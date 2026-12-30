import {
  maxPreviews,
  maxUploadBytes,
  imageLimit,
  maxVideoBytes,
  videoLimit,
} from "./limits";
import { saveMediaSelection } from "./api";
import { PreviewGallery } from "./PreviewGallery";
import { AssetPicker } from "./AssetPicker";
import { useRef, useState } from "react";
import { ImagePlus, Star, Trash2, LibraryBig } from "lucide-react";
import { Dialog } from "./Dialog";
import { mediaType } from "./formats";
import {
  coverId,
  isVideoPreview,
  videoTypes,
  previewTypes,
  type PreviewTarget,
} from "./artwork";

export interface PreviewSelection {
  target: PreviewTarget;
  name: string;
  previews: string[];
}
interface Props extends PreviewSelection {
  library: string;
  readOnly: boolean;
  close: () => void;
  update: (ids: string[]) => void;
}

export function PreviewDialog({
  target,
  name,
  readOnly,
  previews,
  library,
  close,
  update,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [ids, setIds] = useState(previews);
  const cover = coverId(ids);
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
        `Choose up to ${maxPreviews - ids.length} more previews (${maxPreviews} total).`,
      );
      return;
    }
    let saved: string[] | undefined;
    setBusy(true);
    setMessage("");
    try {
      if (action === "library") {
        const res = await saveMediaSelection(library, paths, hide, target);
        saved = (await res.json()) as string[];
        setIds(saved);
        choose(saved[saved.length - paths.size]);
        stopPicking();
        return;
      }
      for (const file of files ?? [undefined]) {
        const type = file && mediaType(file.name);
        const headers: Record<string, string> = { "X-Hoard-Library": library };
        if (file && type) {
          if (!previewTypes.includes(type))
            throw new Error("Choose a PNG, JPEG, WebP, MP4 or WebM file.");
          const video = videoTypes.includes(type);
          if (file.size > (video ? maxVideoBytes : maxUploadBytes))
            throw new Error(
              video
                ? `For clips over ${videoLimit}, choose a video from the library.`
                : `Choose images up to ${imageLimit} each.`,
            );
          headers["Content-Type"] = type;
        }
        const params = new URLSearchParams({ ...target, action });
        if (!file) params.set("image", current);
        const res = await fetch("/api/previews?" + params, {
          method: "POST",
          headers,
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
    <Dialog title="Previews" subtitle={name} close={close} busy={busy}>
      <div className="artwork-editor">
        <p>
          {picking
            ? `Images up to ${imageLimit} each. Videos play from their original library files. The first image is the default cover.`
            : "pack" in target
              ? "Audio files inherit the pack cover unless they have their own cover image."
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
              Mark selected files as preview-only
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
                  {!readOnly && !isVideoPreview(current) && (
                    <button
                      disabled={busy || current === cover}
                      onClick={() => edit("cover")}
                    >
                      <Star />
                      {current === cover ? "Cover image" : "Set as cover"}
                    </button>
                  )}
                  {ids.length > 1 && (
                    <small aria-live="polite">
                      {ids.indexOf(current) + 1} / {ids.length}
                    </small>
                  )}
                  <button
                    hidden={readOnly}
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
            {!readOnly && (
              <>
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
                  {busy ? "Saving…" : "Add files"}
                  <small>
                    PNG, JPEG or WebP up to {imageLimit} · MP4 or WebM up to{" "}
                    {videoLimit}
                  </small>
                  <small>
                    {ids.length} / {maxPreviews} previews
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
