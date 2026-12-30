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
  const [removing, setRemoving] = useState(false);
  function choose(id: string) {
    setCurrent(id);
    setRemoving(false);
  }
  async function edit(
    action: "add" | "remove" | "cover",
    files?: (File | string)[],
  ) {
    if (files && files.length + ids.length > maxPreviews) {
      setMessage("You can add up to " + maxPreviews + " preview images.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      for (const file of files ?? [undefined]) {
        if (file instanceof File && file.size > maxUploadBytes)
          throw new Error("Choose images up to 12 MB each.");
        const params = new URLSearchParams({ ...target, action });
        if (typeof file === "string") params.set("source", file);
        else if (!file) params.set("image", current);
        const res = await fetch("/api/previews?" + params, {
          method: "POST",
          headers: { "X-Hoard-Library": library },
          body: file instanceof File ? file : undefined,
        });
        if (!res.ok)
          throw new Error((await res.text()) || "Could not update previews.");
        const next: string[] = await res.json();
        setIds(next);
        choose(file ? next[next.length - 1] : next[0]);
        update(next);
        setPicking(false);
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
          {"pack" in target
            ? "Audio files inherit the pack cover unless they have their own preview."
            : "The cover takes priority over any existing artwork for this file."}
        </p>
        {picking ? (
          <fieldset disabled={busy}>
            <AssetPicker onPick={(path) => edit("add", [path])} />
            <button onClick={() => setPicking(false)}>Back to previews</button>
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
        <button className="primary cancel" disabled={busy} onClick={close}>
          Done
        </button>
      </footer>
    </Dialog>
  );
}
