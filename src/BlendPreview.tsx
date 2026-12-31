import { useEffect, useState, type ReactNode } from "react";
import { SaveView, type PreviewOwner } from "./SaveView";

export function BlendPreview({
  path,
  owner,
  cover,
}: {
  path: string;
  owner: PreviewOwner;
  cover: ReactNode;
}) {
  const [frame, setFrame] = useState<{ url: string; image: Blob }>();
  const [error, setError] = useState("");
  const { library } = owner;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    async function load() {
      const params = new URLSearchParams({ id: library, path });
      const response = await fetch("/api/blend?" + params, { signal });
      if (!response.ok)
        throw new Error((await response.text()) || "Scene unavailable.");
      const image = await response.blob();
      if (signal.aborted) return;
      url = URL.createObjectURL(image);
      setFrame({ url, image });
    }
    load().catch((cause) => {
      if (!signal.aborted)
        setError(cause.message || "Could not load the Blender preview.");
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, library]);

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
      <SaveView owner={owner} view={{ snapshot: async () => frame.image }} />
    </>
  );
}
