export const metadataSuffix = ".dragon-hoard.json";
export const sourceLimit = 2048;
export const creatorLimit = 256;

export type MetadataStorage =
  "none" | "synced" | "catalog" | "missing" | "unreadable" | "conflict";

export interface AssetDetails {
  storage: MetadataStorage;
  source: string;
  creator: string;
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
