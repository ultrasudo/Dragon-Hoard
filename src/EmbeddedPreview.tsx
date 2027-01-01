import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "./Dialog";

export function EmbeddedPreview({
  image,
  title,
  save,
}: {
  image: Blob;
  title: string;
  save?: (file: File) => void;
}) {
  const [url, setUrl] = useState("");
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const next = URL.createObjectURL(image);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image]);
  function useImage() {
    const ext = image.type === "image/jpeg" ? "jpg" : image.type.split("/")[1];
    save?.(new File([image], "Embedded preview." + ext, { type: image.type }));
    setOpen(false);
  }
  if (failed) return <small>Embedded preview unavailable.</small>;
  return (
    <>
      <button
        className="embedded-preview"
        type="button"
        onClick={() => setOpen(true)}
        aria-label={"Enlarge " + title}
      >
        {url && <img alt={title} src={url} onError={() => setFailed(true)} />}
      </button>
      {open &&
        createPortal(
          <Dialog title={title} close={() => setOpen(false)} busy={false}>
            <img className="unity-zoom" alt={title} src={url} />
            <footer>
              <button className="cancel" onClick={() => setOpen(false)}>
                Close
              </button>
              {save && (
                <button className="primary" onClick={useImage}>
                  Add to previews
                </button>
              )}
            </footer>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
