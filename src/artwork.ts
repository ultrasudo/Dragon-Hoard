import type { Asset } from "./catalog";
import type { Pack } from "./packs";
import { mediaType } from "./formats";

export const previewTypes = ["image/png", "image/jpeg", "image/webp"];
export const maxUploadBytes = 12 * 1024 * 1024;
export const maxPreviews = 100;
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
  if (pack.previews.length) return previewUrl(pack.previews[0], true);
  if (pack.cover) return thumbnailUrl(pack.cover);
}
export function assetArt(asset: Asset, pack?: Pack) {
  if (asset.previews.length) return previewUrl(asset.previews[0], true);
  if (asset.cover) return thumbnailUrl(asset.cover);
  if (asset.kind === "Audio" && pack) return packArt(pack);
  if (mediaType(asset.name).startsWith("image/"))
    return thumbnailUrl(asset.path);
}
