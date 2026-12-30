import type { Asset } from "./catalog";
import type { Pack } from "./packs";
import { mediaType } from "./formats";

export const videoTypes = ["video/mp4", "video/webm"];
export const previewTypes = [
  "image/png",
  "image/jpeg",
  "image/webp",
  ...videoTypes,
];
// Keep existing image identifiers and URLs stable. Video IDs include their container.
export function isVideoPreview(id: string) {
  return id.startsWith("video-") && videoTypes.includes(mediaType(id));
}
export function coverId(ids: string[]) {
  return ids.find((id) => !isVideoPreview(id));
}
export type PreviewTarget = { pack: string } | { path: string };
export interface PreviewBytes {
  thumb: Uint8Array;
  image: Uint8Array;
}

export function previewUrl(id: string, thumbnail = false) {
  return (
    "/api/previews?image=" +
    encodeURIComponent(id) +
    (thumbnail ? "&thumb" : "")
  );
}
function thumbnailUrl(path: string) {
  return "/api/thumbnail?" + new URLSearchParams({ path });
}
export function packArt(pack: Pack) {
  const cover = coverId(pack.previews);
  if (cover) return previewUrl(cover, true);
  if (pack.cover) return thumbnailUrl(pack.cover);
}
export function unityUrl(id: string, path: string) {
  return "/api/unity?" + new URLSearchParams({ id, path });
}
export function assetArt(asset: Asset, pack?: Pack) {
  const cover = coverId(asset.previews);
  if (cover) return previewUrl(cover, true);
  if (asset.cover) return thumbnailUrl(asset.cover);
  if (asset.unity?.cover)
    return (
      unityUrl(asset.unity.library, asset.path) +
      "&version=" +
      asset.unity.version +
      "&preview=" +
      asset.unity.cover
    );
  if (asset.kind === "Audio" && pack) return packArt(pack);
  if (mediaType(asset.name).startsWith("image/"))
    return thumbnailUrl(asset.path);
}
