import { identifyMap, type MapRole } from "./materialMaps";
import type { Material } from "./modelFiles";

// A resolution-specific map overrides its shared fallback for the preview.
// Preserve all files in the download, including alternate normal conventions.
export function surfaceMaps(files: Material[]) {
  const selected = new Map<MapRole, Material>();
  for (const item of files) {
    const role = item.map ?? identifyMap(item.path).map;
    // The preview shader takes a single IOR value. Keep IOR maps in the
    // individual map picker without treating them as transmission masks.
    if (role === "Other" || role === "IOR") continue;
    const current = selected.get(role);
    if (!current || (current.quality === "Shared" && item.quality !== "Shared"))
      selected.set(role, item);
  }
  return selected;
}

// Three.js uses red for occlusion, green for roughness and blue for metallic.
// Only the small in-memory preview needs channel remapping.
export function unpackChannels(
  role: "Glossiness" | "RMA",
  data: Uint8ClampedArray,
) {
  for (let i = 0; i < data.length; i += 4) {
    if (role === "Glossiness") data[i + 1] = 255 - data[i + 1];
    else {
      const blue = data[i + 2];
      data[i + 2] = data[i + 1];
      data[i + 1] = data[i];
      data[i] = blue;
    }
  }
}
