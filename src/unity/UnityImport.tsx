import { PackageOpen } from "lucide-react";
import { useState, useEffect, useEffectEvent } from "react";
import { createPortal } from "react-dom";
import { EmbeddedPreview } from "../EmbeddedPreview";
import type { ImportFile } from "../inboxFiles";
import { packageSource } from "../packageSource";
import { PackageBrowser } from "./UnityPreview";
import { inspectUnity, type UnityLicense, type UnityReview } from "./review";

export function useUnityReview(
  file: ImportFile,
  library: string,
  suggest: (license: UnityLicense) => void,
) {
  const unity = /\.unitypackage$/i.test(file.name);
  const [review, setReview] = useState<UnityReview>();
  const [message, setMessage] = useState("");
  const [skip, setSkip] = useState(false);
  const detected = useEffectEvent(suggest);
  useEffect(() => {
    if (!unity || skip) return;
    const controller = new AbortController();
    const { signal } = controller;
    inspectUnity(packageSource(file, library, signal), signal)
      .then((result) => {
        if (signal.aborted) return;
        if (result.suggested) detected(result.suggested);
        setReview(result);
      })
      .catch(() => {
        if (!signal.aborted)
          setMessage(
            "Cannot read this package. You can still attach a license and import the original.",
          );
      });
    return () => controller.abort();
  }, [file, library, unity, skip]);
  return {
    unity,
    review,
    message: skip ? "Package inspection skipped." : message,
    skip: () => setSkip(true),
    loading: unity && !review && !message && !skip,
  };
}

function Browse({
  name,
  review,
  close,
}: {
  name: string;
  review: UnityReview;
  close: () => void;
}) {
  const [urls, setUrls] = useState<Map<string, string>>();
  useEffect(() => {
    const next = new Map<string, string>();
    for (const [guid, blob] of review.previews)
      next.set(guid, URL.createObjectURL(blob));
    setUrls(next);
    return () => {
      for (const url of next.values()) URL.revokeObjectURL(url);
    };
  }, [review]);
  if (!urls) return null;
  return createPortal(
    <PackageBrowser
      name={name}
      items={review.items}
      preview={(guid) => urls.get(guid)!}
      close={close}
    />,
    document.body,
  );
}

export function UnityImport({
  name,
  inspection,
  choose,
  selected,
  save,
}: {
  name: string;
  inspection: ReturnType<typeof useUnityReview>;
  choose: (license: UnityLicense) => void;
  selected?: UnityLicense;
  save: (file: File) => void;
}) {
  const [open, setOpen] = useState(false);
  const { review, message, loading } = inspection;
  const count = review?.items.filter((item) => !item.folder).length;
  const thumbnails = review?.previews.size;
  const status = loading
    ? "Reading artwork, files and licenses…"
    : message ||
      `${count} ${count === 1 ? "file" : "files"} · ${thumbnails} embedded ${thumbnails === 1 ? "preview" : "previews"}`;
  return (
    <section className="import-row package-review">
      {review?.cover && (
        <EmbeddedPreview
          image={review.cover}
          title="Unity package artwork"
          save={save}
        />
      )}
      <div>
        <b>Unity package</b>
        <small role="status">{status}</small>
        {selected && <small>Using {selected.path}</small>}
        {review && !review.cover && <small>No embedded artwork found.</small>}
      </div>
      {loading && (
        <button className="secondary" onClick={inspection.skip}>
          Skip inspection
        </button>
      )}
      {review && (
        <>
          <button className="secondary" onClick={() => setOpen(true)}>
            <PackageOpen />
            Browse package
          </button>
          {review.licenses.length > 0 &&
            (!selected || review.licenses.length > 1) && (
              <label className="field">
                Package license
                <select
                  aria-label="Package license"
                  value={selected ? review.licenses.indexOf(selected) : ""}
                  onChange={(e) =>
                    choose(review.licenses[Number(e.target.value)])
                  }
                >
                  <option disabled value="">
                    Choose a license from this package
                  </option>
                  {review.licenses.map((license, index) => (
                    <option key={index} value={index}>
                      {license.path}
                    </option>
                  ))}
                </select>
              </label>
            )}
          {open && (
            <Browse name={name} review={review} close={() => setOpen(false)} />
          )}
        </>
      )}
    </section>
  );
}
