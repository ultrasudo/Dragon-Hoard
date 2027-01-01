import { partialCopy } from "./offlineGroup";
import { transaction } from "./transaction";
import { ArchiveStore } from "./archives/store";
import type { ArchiveSummary } from "./archives/reader";
import { groupUnreal, unrealSummary } from "./unreal";
import { UnityStore, type UnitySummary } from "./unity/store";
import type { DriveStatus } from "./networkDrive";
import { companions } from "./assetFiles";
import { GalleryIndex } from "./galleryIndex";
import { normalizeTag } from "./assetDetails";
import type { AssetDetails } from "./assetDetails";
import { MetadataStore } from "./metadata";
import { PreviewStore } from "./previews";
import { PackStore, type Pack } from "./packs";
import { DatabaseSync } from "node:sqlite";
import type { Kind } from "./formats";
import type { Library, Entry } from "./library";

export type Asset = Entry & {
  kind: Kind;
  tags: string[];
  details: AssetDetails;
  packId?: string;
  previews: string[];
  previewOnly: boolean;
  alreadyAdded?: boolean;
  local?: boolean;
  localFiles?: string[];
  partialCopy?: ReturnType<typeof partialCopy>;
  archive?: ArchiveSummary;
  unity?: UnitySummary;
  unreal?: ReturnType<typeof unrealSummary>;
};
export interface Gallery {
  drive?: DriveStatus;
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
  readonly unity: UnityStore;
  readonly archives: ArchiveStore;
  readonly previews: PreviewStore;
  readonly packs: PackStore;
  private snapshot?: { library: Library; scan: ReturnType<Library["scan"]> };
  private cached?: {
    entries: Entry[];
    changes: number;
    revision?: number;
    version: number;
    index: GalleryIndex;
  };
  constructor(filename = ":memory:") {
    this.db = new DatabaseSync(filename);
    this.unity = new UnityStore(this.db);
    this.archives = new ArchiveStore(this.db);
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
    library.drive?.invalidate();
    if (this.snapshot?.library === library) this.snapshot = undefined;
  }

  forgetAsset(id: string, path: string) {
    transaction(this.db, () => {
      for (const table of [
        "tags",
        "asset_files",
        "asset_metadata",
        "metadata_files",
        "preview_only",
        "pack_members",
        "archives",
        "unity_packages",
      ])
        this.db
          .prepare("DELETE FROM " + table + " WHERE library=? AND path=?")
          .run(id, path);
      this.db
        .prepare(
          "DELETE FROM blend_frames WHERE library=? AND (owner=? OR path=?)",
        )
        .run(id, path, path);
      this.db
        .prepare("DELETE FROM imported_previews WHERE library=? AND owner=?")
        .run(id, path);
      this.db
        .prepare(
          "DELETE FROM previews WHERE library=? AND kind='asset' AND owner=?",
        )
        .run(id, path);
    });
  }

  scan(library: Library, refresh = false) {
    if (this.snapshot?.library !== library || refresh) {
      const read = library.drive
        ? library.drive.listing(library, refresh, (listing) =>
            this.metadata.restore(library, listing),
          )
        : library.scan();
      const scan = read.then(async (listing) => {
        if (!library.drive) await this.metadata.restore(library, listing);
        const entries = groupUnreal(
          this.metadata.groupFiles(library.id, listing.entries),
        );
        this.previews.linkImports(library.id, entries);
        return { ...listing, entries };
      });
      this.cached = undefined;
      this.snapshot = { library, scan };
    }
    return this.snapshot.scan;
  }
  private galleryIndex(library: Library, entries: Entry[]) {
    // total_changes tracks writes on this connection. data_version also
    // catches commits from another connection to the same catalog.
    const changes = Number(
      this.db.prepare("SELECT total_changes() AS n").get()?.n,
    );
    const version = Number(
      this.db.prepare("PRAGMA data_version").get()?.data_version,
    );
    const revision = library.drive?.copies.revision;
    const cached = this.cached;
    if (
      cached?.entries === entries &&
      cached.changes === changes &&
      cached.revision === revision &&
      cached.version === version
    )
      return cached.index;
    const packs = this.packs.index(library.id);
    for (const pack of packs.packs)
      pack.previews = this.previews.ids(library.id, { pack: pack.id });
    const tagsByPath = new Map<string, string[]>();
    for (const row of this.db
      .prepare("SELECT path,tag FROM tags WHERE library=? ORDER BY tag")
      .iterate(library.id)) {
      const path = String(row.path);
      const list = tagsByPath.get(path) ?? [];
      list.push(String(row.tag));
      tagsByPath.set(path, list);
    }
    const credits = this.metadata.searchFields(library.id);
    for (const { path, hdri } of entries) {
      if (!hdri?.inheritedLicense) continue;
      const { license } = this.metadata.get(library.id, hdri.owner);
      if (license)
        credits.set(path, (credits.get(path) ?? "") + "\0" + license);
    }
    const index = new GalleryIndex(
      entries,
      packs,
      this.previews.hiddenPaths(library.id),
      tagsByPath,
      credits,
      library.drive?.copies.paths(),
      this.archives.summaries(library.id),
    );
    this.cached = { entries, changes, version, revision, index };
    return index;
  }
  async gallery(library: Library, params: URLSearchParams): Promise<Gallery> {
    const { root, entries, skipped } = await this.scan(
      library,
      params.has("refresh"),
    );
    const index = this.galleryIndex(library, entries);
    const { rows, ...page } = index.page(params);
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
    const assets = rows.map<Asset>(
      ({
        entry: original,
        archive,
        kind,
        previewOnly,
        tags,
        packId,
        local,
      }) => {
        const { unrealFiles, ...entry } = original;
        const details = this.metadata.get(library.id, entry.path);
        if (entry.hdri?.inheritedLicense)
          details.license = this.metadata.get(
            library.id,
            entry.hdri.owner,
          ).license;
        return {
          ...entry,
          archive,
          unreal: unrealFiles && unrealSummary(unrealFiles),
          unity:
            kind === "Unity packages"
              ? this.unity.summary(library.id, entry.path)
              : undefined,
          kind,
          previewOnly,
          tags,
          packId,
          alreadyAdded: used?.has(entry.path),
          local,
          partialCopy:
            local && index.copies
              ? partialCopy(original, index.copies)
              : undefined,
          localFiles:
            index.copies && entry.files
              ? [entry.path, ...companions(entry.files)].filter((path) =>
                  index.copies!.has(path),
                )
              : undefined,
          details,
          previews: this.previews.ids(library.id, { path: entry.path }),
        };
      },
    );
    return {
      ...page,
      drive: library.drive?.status(),
      root,
      id: library.id,
      assets,
      previewOnlyCount: index.previewOnlyCount,
      packs: index.packs,
      skipped,
    };
  }
}
