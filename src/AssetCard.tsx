import { assetArt } from "./artwork";
import type { Pack } from "./packs";
import { typeLabel } from "./unrealType";
import { unrealIcon, useUnrealType } from "./UnrealPackageType";
import { useRef, useState } from "react";
import {
  BookOpen,
  GraduationCap,
  Box,
  Blend,
  Film,
  Type,
  Puzzle,
  HardDrive,
  FileAudio,
  FileVideo,
  Image,
  Sun,
  FileText,
  Archive,
  PackageOpen,
  Boxes,
  FolderKanban,
  File,
  Code,
  Square,
  SquareCheck,
} from "lucide-react";
import { canHide, extension, mediaType } from "./formats";
import { fileUrl } from "./api";
import type { Asset } from "./catalog";

export const icons = {
  "3D models": Box,
  Animations: Film,
  Materials: Blend,
  Fonts: Type,
  "Engine files": Puzzle,
  Images: Image,
  HDRIs: Sun,
  Audio: FileAudio,
  Video: FileVideo,
  Tutorials: GraduationCap,
  Books: BookOpen,
  Documents: FileText,
  Archives: Archive,
  "Unity packages": PackageOpen,
  "Unreal assets": Boxes,
  "Unreal projects": FolderKanban,
  Tools: Code,
  Other: File,
};

function cardLabel(asset: Asset) {
  if (asset.files?.model?.primaryMap) {
    const count = 1 + asset.files.model.materials.length;
    return count + (count === 1 ? " map" : " maps");
  }
  if (asset.kind === "Tutorials") {
    const count = 1 + (asset.files?.learning?.lessons.length ?? 0);
    return count + (count === 1 ? " lesson" : " lessons");
  }
  return asset.kind === "HDRIs" ? "HDRI" : extension(asset.name) || asset.kind;
}

export function AssetCard({
  asset,
  library,
  selected,
  selecting,
  pack,
  open,
}: {
  asset: Asset;
  library: string;
  selected: boolean;
  selecting: boolean;
  pack?: Pack;
  open: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  const card = useRef<HTMLElement>(null);
  const type = useUnrealType(asset, library, asset.path, card);
  const label = type && typeLabel(type);
  const Icon = type ? unrealIcon(type) : icons[asset.kind];
  const src = assetArt(asset, pack);
  return (
    <article ref={card} className={selected ? "selected" : ""}>
      <button
        className="card"
        title={label ? asset.path + " · " + label : asset.path}
        disabled={selecting && !canHide(asset.kind)}
        onClick={open}
        aria-pressed={selected}
      >
        <div className="art">
          {src && failed !== src ? (
            <img
              loading="lazy"
              alt=""
              src={src}
              onError={() => setFailed(src)}
            />
          ) : (
            <Icon />
          )}
          {!selecting && asset.local && (
            <div
              className={
                asset.partialCopy ? "local-badge partial" : "local-badge"
              }
              title={
                asset.partialCopy ? "Some files offline" : "Available offline"
              }
            >
              <HardDrive />
            </div>
          )}
          {selecting && canHide(asset.kind) && (
            <div className="image-mark">
              {selected ? <SquareCheck /> : <Square />}
            </div>
          )}
          <small>
            {label ?? cardLabel(asset)}
            {!!asset.files?.formats.length && " +" + asset.files.formats.length}
          </small>
        </div>
        {label && <small className="unreal-list-type">{label}</small>}
        <strong>{asset.files?.model?.primaryMap?.name ?? asset.name}</strong>
        <span>
          {asset.archive &&
            asset.archive.count +
              (asset.archive.count === 1 ? " file · " : " files · ")}
          {asset.unreal && asset.unreal.files + " files · "}
          {asset.unity &&
            asset.unity.count +
              (asset.unity.count === 1 ? " file · " : " files · ")}
          {asset.details.creator && asset.details.creator + " · "}
          {asset.tags.length
            ? asset.tags.map((t) => "#" + t).join("  ")
            : (pack?.name ?? asset.kind)}
        </span>
      </button>
      {mediaType(asset.name).startsWith("audio/") && (
        <audio controls preload="none" src={fileUrl(asset.path)} />
      )}
    </article>
  );
}
