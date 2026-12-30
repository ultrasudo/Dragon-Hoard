import { pageSize } from "./limits";
import { normalizeTag } from "./assetDetails";
import type { AssetDetails } from "./assetDetails";
import { MetadataStore } from "./metadata";
import { previewTypes } from "./artwork";
import { PreviewStore } from "./previews";
import { PackStore, type Pack } from "./packs";
import { DatabaseSync } from "node:sqlite";
import { assetKind, mediaType, type Kind } from "./formats";
import type { Library, Entry } from "./library";

export type Asset = Entry & {
  kind: Kind;
  tags: string[];
  details: AssetDetails;
  packId?: string;
  previews: string[];
  previewOnly: boolean;
  alreadyAdded?: boolean;
};
export interface Gallery {
  root: string;
  id: string;
  assets: Asset[];
  packs: Pack[];
  total: number;
  previewOnlyCount: number;
  matched: number;
  skipped: number;
  kinds: [Kind, number][];
  tags: [string, number][];
}

export class Catalog {
  private db: DatabaseSync;
  readonly metadata: MetadataStore;
  readonly previews: PreviewStore;
  readonly packs: PackStore;
  private snapshot?: { library: Library; scan: ReturnType<Library["scan"]> };
  constructor(filename = ":memory:") {
    this.db = new DatabaseSync(filename);
    this.metadata = new MetadataStore(this.db);
    this.packs = new PackStore(this.db);
    this.previews = new PreviewStore(this.db);
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS tags (library TEXT, path TEXT, tag TEXT, PRIMARY KEY(library,path,tag))",
    );
  }
  close() {
    this.db.close();
  }

  async change(library: Library, path: string, value: unknown) {
    if (
      !value ||
      typeof value !== "object" ||
      !("id" in value) ||
      value.id !== library.id ||
      !("tag" in value) ||
      typeof value.tag !== "string" ||
      !("action" in value) ||
      (value.action !== "add" && value.action !== "remove")
    )
      throw new Error();
    const tag = normalizeTag(value.tag);
    const sql =
      value.action === "add"
        ? "INSERT OR IGNORE INTO tags VALUES(?,?,?)"
        : "DELETE FROM tags WHERE library=? AND path=? AND tag=?";
    await this.metadata.editTags(library, path, () => {
      this.db.prepare(sql).run(library.id, path, tag);
    });
  }

  invalidate(library: Library) {
    if (this.snapshot?.library === library) this.snapshot = undefined;
  }

  scan(library: Library, refresh = false) {
    if (this.snapshot?.library !== library || refresh) {
      const scan = library.scan().then(async (listing) => {
        await this.metadata.restore(library, listing);
        return listing;
      });
      this.snapshot = { library, scan };
    }
    return this.snapshot.scan;
  }
  async gallery(library: Library, params: URLSearchParams): Promise<Gallery> {
    const { root, entries, skipped } = await this.scan(
      library,
      params.has("refresh"),
    );
    const index = this.packs.index(library.id);
    for (const pack of index.packs)
      pack.previews = this.previews.ids(library.id, { pack: pack.id });
    const requested = params.get("pack");
    const previewOnlyView = params.get("view") === "preview-only";
    const hidden = this.previews.hiddenPaths(library.id);
    let previewOnlyCount = 0;
    let total = 0;
    const tagsByPath = new Map<string, string[]>();
    for (const row of this.db
      .prepare("SELECT path,tag FROM tags WHERE library=? ORDER BY tag")
      .all(library.id)) {
      const path = String(row.path);
      const list = tagsByPath.get(path) ?? [];
      list.push(String(row.tag));
      tagsByPath.set(path, list);
    }
    const search = params.get("q")?.trim().toLowerCase() ?? "";
    const credited = this.metadata.matching(library.id, search);
    const kind = params.get("kind");
    const filter = params.get("tag");
    const artworkOnly = params.has("artwork");
    const ownerPack = params.get("ownerPack");
    const ownerFile = params.get("ownerFile");
    const used =
      artworkOnly && (ownerPack || ownerFile)
        ? this.previews.sources(
            library.id,
            ownerPack ? { pack: ownerPack } : { path: ownerFile! },
          )
        : undefined;
    const offset = Math.max(0, Number(params.get("offset")) || 0);
    const kinds = new Map<Kind, number>();
    const counts = new Map<string, number>();
    const assets: Asset[] = [];
    let matched = 0;
    for (const entry of entries) {
      const previewOnly = hidden.has(entry.path);
      const pack = index.include(entry, previewOnly);
      if (previewOnly) previewOnlyCount++;
      if (requested && requested !== pack?.id) continue;
      if (artworkOnly) {
        if (!previewTypes.includes(mediaType(entry.name))) continue;
      } else if (previewOnly !== previewOnlyView) continue;
      total++;
      const tags = tagsByPath.get(entry.path) ?? [];
      const type = assetKind(entry.name);
      kinds.set(type, (kinds.get(type) ?? 0) + 1);
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);

      if ((kind && type !== kind) || (filter && !tags.includes(filter)))
        continue;
      if (
        search &&
        !entry.path.toLowerCase().includes(search) &&
        !pack?.name.toLowerCase().includes(search) &&
        !credited.has(entry.path) &&
        !tags.some((t) => t.includes(search))
      )
        continue;
      if (matched++ >= offset && assets.length < pageSize)
        assets.push({
          ...entry,
          previewOnly,
          alreadyAdded: used?.has(entry.path),
          kind: type,
          details: this.metadata.get(library.id, entry.path),
          tags,
          packId: pack?.id,
          previews: this.previews.ids(library.id, { path: entry.path }),
        });
    }
    return {
      root,
      id: library.id,
      assets,
      matched,
      total,
      previewOnlyCount,
      packs: index.packs,
      skipped,
      kinds: [...kinds].sort(),
      tags: [...counts].sort(),
    };
  }
}
