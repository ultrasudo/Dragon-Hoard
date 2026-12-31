import { Download, FileDown } from "lucide-react";
import { fileUrl } from "./api";
import type { Asset } from "./catalog";

export function LearningPanel({
  entry,
  library,
  offline,
}: {
  entry: Asset;
  library: string;
  offline: boolean;
}) {
  const paths = entry.files?.learning?.resources;
  if (!paths?.length) return null;
  const local = offline ? new Set(entry.localFiles) : undefined;
  const prefix = entry.path.slice(0, -entry.name.length) + "Resources/";
  const params = new URLSearchParams({ library, asset: entry.path });
  return (
    <section className="resource-panel">
      <details open={paths.length <= 4}>
        <summary>Resources ({paths.length})</summary>
        <div>
          {paths.map((path) => {
            const name = path.slice(prefix.length);
            return local && !local.has(path) ? (
              <span key={path}>{name} · Offline copy unavailable</span>
            ) : (
              <a
                key={path}
                href={fileUrl(path) + "&download"}
                download={name.split("/").pop()}
                title={name}
              >
                <FileDown />
                {name}
              </a>
            );
          })}
        </div>
      </details>
      {paths.length > 1 &&
        (!local || paths.every((path) => local.has(path))) && (
          <a href={"/api/resources?" + params} download>
            <Download />
            Download resources (ZIP)
          </a>
        )}
    </section>
  );
}
