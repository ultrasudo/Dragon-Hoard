import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SaveView, type PreviewOwner } from "./SaveView";

export function BlendPreview({
  path,
  owner,
  quality,
  cover,
  unavailable,
}: {
  path: string;
  owner: PreviewOwner;
  quality?: string;
  cover?: string;
  unavailable?: string;
}) {
  const [frame, setFrame] = useState<{
    url: string;
    image: Blob;
    localOnly: boolean;
    quality?: string;
    missing: number;
    names: string[];
  }>();
  const [failedCover, setFailedCover] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"loading" | "rendering" | null>("loading");
  const request = useRef<AbortController | null>(null);
  const { library, path: asset } = owner;
  const [hasSavedView] = useState(!!cover);
  const cachedOnly = !!unavailable || hasSavedView;
  const load = useCallback(
    async (refresh: boolean) => {
      request.current?.abort();
      request.current = new AbortController();
      const { signal } = request.current;
      setError("");
      setBusy(refresh ? "rendering" : "loading");
      try {
        const params = new URLSearchParams({ id: library, path, asset });
        if (quality) params.set("quality", quality);
        if (!refresh && cachedOnly) params.set("cached", "");
        const response = await fetch("/api/blend?" + params, {
          signal,
          method: refresh ? "POST" : "GET",
          headers: { "X-Hoard-Library": library },
        });
        if (response.status === 204) return;
        if (!response.ok)
          throw new Error((await response.text()) || "Scene unavailable.");
        const image = await response.blob();
        if (signal.aborted) return;
        setFrame({
          image,
          localOnly: response.headers.has("X-Hoard-Preview-Local"),
          quality: response.headers.get("X-Hoard-Render-Quality") ?? undefined,
          missing: Number(response.headers.get("X-Hoard-Missing-Textures")),
          names: JSON.parse(
            decodeURIComponent(
              response.headers.get("X-Hoard-Missing-Names") ?? "[]",
            ),
          ),
          url: URL.createObjectURL(image),
        });
      } catch (cause) {
        if (!signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load the Blender preview.",
          );
      } finally {
        if (!signal.aborted) setBusy(null);
      }
    },
    [path, library, asset, quality, cachedOnly],
  );

  useEffect(() => {
    void load(false);
    return () => request.current?.abort();
  }, [load]);
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url);
    },
    [frame],
  );

  const differentQuality = frame && frame.quality !== quality;
  return (
    <>
      {frame ? (
        <img src={frame.url} alt="Blender scene preview" />
      ) : cover && cover !== failedCover ? (
        <img
          src={cover}
          alt="Saved preview"
          onError={() => setFailedCover(cover)}
        />
      ) : null}
      {busy === "loading" && !frame && !cover && (
        <p className="blend-status" role="status">
          Loading Blender preview…
        </p>
      )}
      {error && (
        <p className="blend-status" role="alert">
          {error}
        </p>
      )}
      {frame?.localOnly && (
        <small className="blend-status" role="status">
          Saved on this computer only. Check library write access and reopen the
          preview to share it.
        </small>
      )}
      {differentQuality && (
        <small className="blend-status">
          {frame.quality
            ? "Last rendered with " + frame.quality + " materials."
            : "Last rendered without a material set."}
          {!unavailable && " Render again to use the current selection."}
        </small>
      )}
      {frame && frame.missing > 0 && (
        <p className="blend-status" role="status">
          {frame.missing === 1
            ? "1 texture was unavailable when rendered."
            : frame.missing + " textures were unavailable when rendered."}{" "}
          {frame.names.length > 0 && (
            <span>
              {frame.names.join(", ")}
              {frame.missing > frame.names.length && "…"}
            </span>
          )}
          This preview uses fallback colors. Check Edit files &amp; textures or
          pack the maps in Blender, then render again.
        </p>
      )}
      {unavailable && !busy && (
        <small className="blend-status">{unavailable}</small>
      )}
      {busy !== "loading" && (frame || !unavailable) && (
        <div className="blend-actions">
          {frame && (
            <SaveView
              key={frame.url}
              owner={owner}
              view={{ snapshot: async () => frame.image }}
            />
          )}
          {!unavailable && (
            <button
              type="button"
              className="secondary"
              disabled={!!busy}
              onClick={() => load(true)}
            >
              <RefreshCw />{" "}
              {busy
                ? "Rendering…"
                : frame || cover
                  ? "Render again"
                  : "Render preview"}
            </button>
          )}
        </div>
      )}
    </>
  );
}
