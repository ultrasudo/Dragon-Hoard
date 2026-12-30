import { useState } from "react";
import {
  Box,
  FileAudio,
  FileVideo,
  Image,
  FileText,
  Archive,
  File,
  Code,
} from "lucide-react";
import { extension, mediaType } from "./formats";
import { fileUrl } from "./api";
import type { Asset } from "./catalog";

export const icons = {
  "3D models": Box,
  Images: Image,
  Audio: FileAudio,
  Video: FileVideo,
  Documents: FileText,
  Packs: Archive,
  Tools: Code,
  Other: File,
};

export function AssetCard({
  asset,
  selected,
  open,
}: {
  asset: Asset;
  selected: boolean;
  open: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const Icon = icons[asset.kind];
  const canPreview =
    !failed && (asset.cover || mediaType(asset.name).startsWith("image/"));
  return (
    <article className={selected ? "selected" : ""}>
      <button
        className="card"
        title={asset.path}
        onClick={open}
        aria-pressed={selected}
      >
        <div className="art">
          {canPreview ? (
            <img
              loading="lazy"
              alt=""
              src={
                "/api/thumbnail?" +
                new URLSearchParams({ path: asset.cover ?? asset.path })
              }
              onError={() => setFailed(true)}
            />
          ) : (
            <Icon />
          )}
          <small>{extension(asset.name) || asset.kind}</small>
        </div>
        <strong>{asset.name}</strong>
        <span>
          {asset.tags.length
            ? asset.tags.map((t) => "#" + t).join("  ")
            : asset.kind}
        </span>
      </button>
      {mediaType(asset.name).startsWith("audio/") && (
        <audio controls preload="none" src={fileUrl(asset.path)} />
      )}
    </article>
  );
}
