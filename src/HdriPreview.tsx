import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import { Expand, Globe, Image } from "lucide-react";
import { Dialog } from "./Dialog";
import { SaveView, type PreviewOwner } from "./SaveView";
import "./hdri.css";

const Panorama = lazy(() => import("./Panorama"));

export function HdriPreview({
  src,
  name,
  toneMapped,
  save,
  owner,
}: {
  src: string;
  name: string;
  toneMapped?: boolean;
  save?: () => void;
  owner?: PreviewOwner;
}) {
  const [image, setImage] = useState<HTMLImageElement>();
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const label = toneMapped ? "Tone-mapped preview" : "HDRI preview";
  const panorama =
    image &&
    image.naturalWidth > image.naturalHeight &&
    Math.abs(image.naturalWidth - 2 * image.naturalHeight) <= 1;
  function close() {
    setOpen(false);
    setImmersive(false);
  }
  if (failed)
    return <p>{label} unavailable. The original file is still available.</p>;
  return (
    <>
      <button
        type="button"
        className="hdri-image"
        aria-label={"Enlarge " + label + " for " + name}
        disabled={!image}
        onClick={() => setOpen(true)}
      >
        <img
          src={src}
          alt={label + " of " + name}
          onLoad={(event) => setImage(event.currentTarget)}
          onError={() => setFailed(true)}
        />
        <span>
          <Expand />
          {panorama ? "Enlarge · 360°" : "Enlarge"}
        </span>
      </button>
      {open &&
        image &&
        createPortal(
          <Dialog title={label} subtitle={name} busy={false} close={close}>
            <div className="hdri-stage">
              {immersive ? (
                <Suspense fallback="Opening panorama…">
                  <Panorama
                    image={image}
                    failed={() => {
                      setUnavailable(true);
                      setImmersive(false);
                    }}
                  />
                </Suspense>
              ) : (
                <img src={src} alt={name} />
              )}
            </div>
            <footer>
              {unavailable ? (
                <small role="status">360° view requires WebGL.</small>
              ) : (
                panorama && (
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setImmersive(!immersive)}
                  >
                    {immersive ? (
                      <>
                        <Image /> Flat view
                      </>
                    ) : (
                      <>
                        <Globe /> View 360°
                      </>
                    )}
                  </button>
                )
              )}
              {immersive && <small>Drag to look around.</small>}
              <button type="button" className="cancel" onClick={close}>
                Close
              </button>
              {!immersive && save && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    save();
                    close();
                  }}
                >
                  Add to previews
                </button>
              )}
              {!immersive && owner && (
                <SaveView
                  owner={owner}
                  view={{
                    snapshot: async () => {
                      const response = await fetch(src);
                      if (!response.ok)
                        throw new Error("Cannot read this preview.");
                      return response.blob();
                    },
                  }}
                />
              )}
            </footer>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
