import type { Asset } from "./catalog";
import type { Pack } from "./packs";
import { mediaType, rasterFormat } from "./formats";
import { identifyMap, type MapRole } from "./materialMaps";

export const videoTypes = ["video/mp4", "video/webm"];
export const viewPattern = /^(.+)\.dragon-hoard-view-[\da-f-]{36}\.webp$/;
export const renderPattern =
  /^(.+\.blend)\.dragon-hoard-render-([a-z0-9]+)\.png$/i;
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
export type ThumbnailMode = "hdri" | "displacement" | "tonemapped";
export function thumbnailUrl(path: string, mode?: ThumbnailMode) {
  const params = new URLSearchParams({ path });
  if (mode) params.set(mode, "1");
  return "/api/thumbnail?" + params;
}
export function packArt(pack: Pack) {
  const cover = coverId(pack.previews);
  if (cover) return previewUrl(cover, true);
  if (pack.cover) return thumbnailUrl(pack.cover);
}
export function unityUrl(id: string, path: string) {
  return "/api/unity?" + new URLSearchParams({ id, path });
}
export function assetArt(
  asset: Asset,
  pack?: Pack,
  materials:
    { path: string; map?: MapRole; dependency?: true }[] | undefined = asset
    .files?.model?.materials,
) {
  const cover = coverId(asset.previews);
  if (cover) return previewUrl(cover, true);
  if (asset.cover) return thumbnailUrl(asset.cover);
  if (asset.renderCover) return thumbnailUrl(asset.renderCover);
  if (asset.unity?.cover)
    return (
      unityUrl(asset.unity.library, asset.path) +
      "&version=" +
      asset.unity.version +
      "&preview=" +
      asset.unity.cover
    );
  if (asset.kind === "Audio" && pack) return packArt(pack);
  if (asset.kind === "Materials") {
    const primary = asset.files?.model?.primaryMap;
    const maps = (materials ?? []).filter(
      (m) => !m.dependency && rasterFormat(m.path),
    );
    if (primary) maps.unshift({ path: asset.path, map: primary.map });
    const color = maps.find(
      (m) => (m.map ?? identifyMap(m.path).map) === "Base color",
    );
    const map = color ?? maps[0];
    if (map) return thumbnailUrl(map.path);
  }
  if (rasterFormat(asset.name))
    return thumbnailUrl(asset.path, asset.files?.hdri ? "hdri" : undefined);
}
