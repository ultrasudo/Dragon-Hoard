import { useEffect, useState, type ReactNode } from "react";
import { SaveView, type PreviewOwner } from "./SaveView";

export function BlendPreview({
  path,
  owner,
  quality,
  cover,
}: {
  path: string;
  owner: PreviewOwner;
  quality?: string;
  cover: ReactNode;
}) {
  const [frame, setFrame] = useState<{
    url: string;
    image: Blob;
    missing: number;
    names: string[];
  }>();
  const [error, setError] = useState("");
  const { library, path: asset } = owner;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function load() {
      const params = new URLSearchParams({ id: library, path });
      if (quality) {
        params.set("asset", asset);
        params.set("quality", quality);
      }
      const response = await fetch("/api/blend?" + params, { signal });
      if (!response.ok)
        throw new Error((await response.text()) || "Scene unavailable.");
      const image = await response.blob();
      if (signal.aborted) return;
      url = URL.createObjectURL(image);
      setFrame({
        url,
        image,
        missing: Number(response.headers.get("X-Hoard-Missing-Textures")),
        names: JSON.parse(
          decodeURIComponent(
            response.headers.get("X-Hoard-Missing-Names") ?? "[]",
          ),
        ),
      });
    }
    load().catch((cause) => {
      if (!signal.aborted)
        setError(cause.message || "Could not load the Blender preview.");
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, library, asset, quality]);

  if (!frame)
    return (
      <>
        {cover}
        <p className="blend-status" role="status">
          {error || "Rendering in Blender…"}
        </p>
      </>
    );
  return (
    <>
      <img className="cover-art" src={frame.url} alt="Blender scene preview" />
      {frame.missing > 0 && (
        <p className="blend-status" role="status">
          {frame.missing === 1
            ? "1 texture is unavailable."
            : frame.missing + " textures are unavailable."}{" "}
          {frame.names.length > 0 && (
            <span>
              {frame.names.join(", ")}
              {frame.missing > frame.names.length && "…"}
            </span>
          )}
          Using fallback colors. Check the map names in Edit files &amp;
          textures or pack them in Blender.
        </p>
      )}
      <SaveView owner={owner} view={{ snapshot: async () => frame.image }} />
    </>
  );
}
