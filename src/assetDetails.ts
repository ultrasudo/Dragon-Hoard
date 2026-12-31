export const metadataSuffix = ".dragon-hoard.json";
export const sourceLimit = 2048;
export const licenseLimit = 2048;
export const creatorLimit = 256;

export type MetadataStorage =
  "none" | "synced" | "catalog" | "missing" | "unreadable" | "conflict";

export interface Credits {
  source: string;
  creator: string;
  license: string;
}
export interface AssetDetails extends Credits {
  storage: MetadataStorage;
  revision: number;
}

export function sourceLink(source: string) {
  try {
    const url = new URL(source);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    )
      return url.href;
  } catch {
    // Plain store names and other non-URL sources are valid credits.
  }
}

export function normalizeTag(value: string) {
  const tag = value
    .trim()
    .replace(/^[#\s]+/, "")
    .normalize()
    .toLowerCase();
  if (!tag || tag.length > 48 || /[\x00-\x1f,]/.test(tag))
    throw new Error("Invalid tag");
  return tag;
}
