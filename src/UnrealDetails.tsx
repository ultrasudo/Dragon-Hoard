import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { fileUrl } from "./api";
import type { Asset } from "./catalog";
import { unrealProject } from "./unreal";

export function UnrealDetails({
  entry,
  size,
  library,
  offline,
}: {
  entry: Asset;
  size?: number;
  library: string;
  offline: boolean;
}) {
  const project = unrealProject(entry.name);
  const [engine, setEngine] = useState("");
  useEffect(() => {
    setEngine("");
    if (!project || !size || size < 0 || size > 256 * 1024) return;
    const controller = new AbortController();
    fetch(fileUrl(entry.path), { signal: controller.signal })
      .then((response) => response.json())
      .then((value) => {
        if (
          typeof value?.EngineAssociation === "string" &&
          !controller.signal.aborted
        )
          setEngine(value.EngineAssociation.slice(0, 80));
      })
      .catch(() => {}); // Unknown or custom descriptors are still usable files.
    return () => controller.abort();
  }, [project, entry.path, size]);

  const files = entry.unreal;
  return (
    <>
      <p>
        Unreal Engine {engine}
        {files ? " · " + files.files + " files" : ""}
        {files &&
          project &&
          " · " +
            files.assets +
            (files.assets === 1 ? " asset · " : " assets · ") +
            files.maps +
            (files.maps === 1 ? " map" : " maps")}
      </p>
      {files && offline && entry.partialCopy?.missingUnreal ? (
        <p>Reconnect to download the complete Unreal package.</p>
      ) : (
        files &&
        size !== undefined &&
        size >= 0 && (
          <a
            className="asset-license"
            href={
              "/api/unreal?" +
              new URLSearchParams({ library, asset: entry.path })
            }
            download
          >
            <Download />{" "}
            {project ? "Download project (ZIP)" : "Asset + companions (ZIP)"}
          </a>
        )
      )}
      {project && !files && (
        <p>
          Descriptor only. Import the project folder to include its content.
        </p>
      )}
    </>
  );
}
