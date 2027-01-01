import { validLibraryName } from "../libraryName";
export class UnityError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface UnityItem {
  guid: string;
  path: string;
  size: number;
  meta: boolean;
  folder: boolean;
  preview: boolean;
}

export interface UnityManifest {
  version: string;
  items: UnityItem[];
}

function unityPath(data: Uint8Array) {
  const path = new TextDecoder("utf8", { fatal: true })
    .decode(data)
    .replace(/[\0\r\n]+$/, "")
    .replaceAll("\\", "/");
  const parts = path.split("/");
  if (parts.length > 64 || parts.some((part) => !validLibraryName(part)))
    throw new UnityError(
      "This package contains an unsafe or unsupported Unity path.",
    );
  return path;
}

export const memberPath =
  /^(?:\.\/)?([0-9a-fA-F]{32})\/(pathname|asset|asset\.meta|preview\.png)$/;

export const maxExpanded = 16 * 1024 ** 3;
export const maxItems = 50000;
export class UnityIndex {
  private items = new Map<string, UnityItem>();
  private seen = new Set<string>();
  private paths = 0;
  add(match: RegExpExecArray) {
    const { items, seen } = this;
    const guid = match[1].toLowerCase();
    const part = match[2];
    const key = guid + "/" + part;
    if (seen.has(key)) throw new UnityError("Duplicate package entry.");
    seen.add(key);
    let item = items.get(guid);
    if (!item) {
      if (items.size >= maxItems)
        throw new UnityError("Package exceeds 50,000 items.", 413);
      item = {
        guid,
        path: "",
        size: 0,
        folder: true,
        meta: false,
        preview: false,
      };
      items.set(guid, item);
    }

    return { guid, part, item };
  }
  pathname(item: UnityItem, data: Uint8Array) {
    this.paths += data.length;
    if (data.length > 4096 || this.paths > 16 * 1024 ** 2)
      throw new UnityError("Package path limit exceeded.", 413);
    item.path = unityPath(data);
  }
  finish() {
    const { items } = this;
    const names = new Set<string>();
    const list = [...items.values()];
    for (const item of list) {
      if (!item.path) throw new UnityError("Missing Unity asset pathname.");
      const key = item.path.normalize().toLowerCase();
      if (names.has(key))
        throw new UnityError("Several Unity items use the same path.");
      names.add(key);
    }
    if (!list.some((item) => !item.folder))
      throw new UnityError("No Unity asset files found.");
    list.sort((a, b) => a.path.localeCompare(b.path));

    return list;
  }
}
