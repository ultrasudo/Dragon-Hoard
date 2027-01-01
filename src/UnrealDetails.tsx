import { ProjectPackage } from "./UnrealPackageType";
import { PickerPages } from "./PickerPage";
import { Download, Search } from "lucide-react";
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
  const [expanded, setExpanded] = useState(false);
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
      {project && files && files.assets + files.maps > 0 && (
        <details
          className="project-packages"
          onToggle={(e) => setExpanded(e.currentTarget.open)}
        >
          <summary>Asset types</summary>
          {expanded && <ProjectPackages entry={entry} library={library} />}
        </details>
      )}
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

function ProjectPackages({
  entry,
  library,
}: {
  entry: Asset;
  library: string;
}) {
  const [query, search] = useState("");
  const [offset, page] = useState(0);
  const [data, setData] = useState<{
    matched: number;
    paths: string[];
  } | null>();
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      library,
      path: entry.path,
      q: query,
      offset: String(offset),
    });
    setData(undefined);
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch("/api/unreal-type?" + params, {
            signal: controller.signal,
          });
          if (!response.ok) throw new Error();
          const result = await response.json();
          if (!controller.signal.aborted) setData(result);
        } catch {
          if (!controller.signal.aborted) setData(null);
        }
      },
      query ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [library, entry.path, query, offset]);
  return (
    <>
      <label className="search-field">
        <Search />
        <input
          type="search"
          aria-label="Find project assets"
          placeholder="Find by name or path…"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            page(0);
          }}
        />
      </label>
      {!data ? (
        <p>{data === null ? "Project unavailable." : "Reading project…"}</p>
      ) : data.matched === 0 ? (
        <p>No matching files.</p>
      ) : (
        <>
          <ul key={offset}>
            {data.paths.map((path) => (
              <ProjectPackage
                key={path}
                entry={entry}
                library={library}
                path={path}
              />
            ))}
          </ul>
          <PickerPages
            matched={data.matched}
            offset={offset}
            page={page}
            noun="project files"
          />
        </>
      )}
    </>
  );
}
