import type { DatabaseSync } from "node:sqlite";
import type { Library, Listing } from "./library";
import {
  creatorLimit,
  sourceLimit,
  type AssetDetails,
  type MetadataStorage,
} from "./assetDetails";
import {
  field,
  MetadataError,
  readSidecar,
  SidecarConflict,
  writeSidecar,
  type PortableMetadata,
} from "./sidecar";

export class MetadataStore {
  private queue = Promise.resolve();

  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS asset_metadata (
        library TEXT NOT NULL, path TEXT NOT NULL,
        source TEXT NOT NULL, creator TEXT NOT NULL, revision INTEGER NOT NULL,
        PRIMARY KEY(library,path)
      );
      CREATE TABLE IF NOT EXISTS metadata_files (
        library TEXT NOT NULL, path TEXT NOT NULL,
        storage TEXT NOT NULL, digest TEXT,
        PRIMARY KEY(library,path)
      );
    `);
  }

  // Serialize imports and edits, but never hold a SQLite write lock over NAS I/O.
  private serial<T>(work: () => Promise<T>) {
    const task = this.queue.then(work);
    this.queue = task.then(
      () => {},
      () => {},
    );
    return task;
  }

  private transaction(work: () => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      work();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  get(library: string, path: string): AssetDetails {
    const row = this.db
      .prepare(
        `
      SELECT source,creator,revision,storage FROM asset_metadata
      LEFT JOIN metadata_files USING (library,path)
      WHERE library=? AND path=?`,
      )
      .get(library, path);
    return {
      source: String(row?.source ?? ""),
      creator: String(row?.creator ?? ""),
      revision: Number(row?.revision ?? 0),
      storage: (row?.storage ?? (row ? "catalog" : "none")) as MetadataStorage,
    };
  }

  private tags(library: string, path: string) {
    return this.db
      .prepare("SELECT tag FROM tags WHERE library=? AND path=? ORDER BY tag")
      .all(library, path)
      .map((row) => String(row.tag));
  }

  private digest(library: string, path: string) {
    return (this.db
      .prepare("SELECT digest FROM metadata_files WHERE library=? AND path=?")
      .get(library, path)?.digest ?? null) as string | null;
  }

  private status(
    library: string,
    path: string,
    storage: MetadataStorage,
    digest: string | null,
  ) {
    this.db
      .prepare(
        `
      INSERT INTO metadata_files(library,path,storage,digest) VALUES(?,?,?,?)
      ON CONFLICT(library,path) DO UPDATE SET storage=excluded.storage,digest=excluded.digest
    `,
      )
      .run(library, path, storage, digest);
  }

  private credits(
    library: string,
    path: string,
    source: string,
    creator: string,
  ) {
    this.db
      .prepare(
        `
      INSERT INTO asset_metadata(library,path,source,creator,revision) VALUES(?,?,?,?,1)
      ON CONFLICT(library,path) DO UPDATE SET
        source=excluded.source, creator=excluded.creator, revision=revision+1
    `,
      )
      .run(library, path, source, creator);
  }

  matching(library: string, search: string) {
    const matches = new Set<string>();
    if (search) {
      for (const row of this.db
        .prepare(
          "SELECT path,source,creator FROM asset_metadata WHERE library=?",
        )
        .iterate(library)) {
        if (
          String(row.source).toLowerCase().includes(search) ||
          String(row.creator).toLowerCase().includes(search)
        )
          matches.add(String(row.path));
      }
    }
    return matches;
  }

  async save(library: Library, path: string, value: Record<string, unknown>) {
    if (value?.id !== library.id)
      throw new MetadataError("Library changed. Refresh to continue.");
    const source = field(value.source, sourceLimit);
    const creator = field(value.creator, creatorLimit);
    return this.serial(async () => {
      const file = await library.assertFile(path);
      const current = this.get(library.id, path);
      if (current.revision !== value.revision)
        throw new MetadataError(
          "These details changed. Refresh before saving.",
        );
      await this.persist(library.id, path, file, () =>
        this.credits(library.id, path, source, creator),
      );
      return this.get(library.id, path);
    });
  }

  editTags(library: Library, path: string, edit: () => void) {
    return this.serial(async () => {
      const file = await library.assertFile(path);
      // Existing tag-only libraries remain catalog-only until Save metadata.
      if (!this.get(library.id, path).revision) return edit();
      await this.persist(library.id, path, file, edit);
    });
  }

  private async persist(
    library: string,
    path: string,
    file: string,
    edit: () => void,
  ) {
    const previous = this.digest(library, path);
    // A crash or read-only share must leave the new catalog copy intact.
    this.transaction(() => {
      edit();
      this.status(library, path, "catalog", previous);
    });
    const { source, creator } = this.get(library, path);
    const data: PortableMetadata = {
      version: 1,
      source,
      creator,
      tags: this.tags(library, path),
    };
    let digest: string;
    try {
      digest = await writeSidecar(file, data, previous);
    } catch (error) {
      if (error instanceof SidecarConflict)
        this.status(library, path, "conflict", previous);
      return;
    }
    this.status(library, path, "synced", digest);
  }

  restore(library: Library, listing: Listing) {
    return this.serial(async () => {
      const { id } = library;
      for (const row of this.db
        .prepare(
          "SELECT path,digest FROM metadata_files WHERE library=? AND storage='synced'",
        )
        .all(id)) {
        if (!listing.sidecars.has(String(row.path)))
          this.status(id, String(row.path), "missing", String(row.digest));
      }
      if (!listing.sidecars.size) return;
      for (const { path } of listing.entries) {
        if (!listing.sidecars.has(path)) continue;
        const current = this.get(id, path);
        const previous = this.digest(id, path);
        let file;
        try {
          file = await readSidecar(await library.assertFile(path));
        } catch {
          if (!current.revision) this.credits(id, path, "", "");
          const pending =
            current.storage === "catalog" || current.storage === "conflict";
          this.status(id, path, pending ? "conflict" : "unreadable", previous);
          continue;
        }
        if (!file) continue;
        if (file.digest === previous) {
          if (current.storage === "missing" || current.storage === "unreadable")
            this.status(id, path, "synced", previous);
          continue;
        }
        if (
          current.revision &&
          (current.storage === "catalog" || current.storage === "conflict")
        ) {
          this.status(id, path, "conflict", previous);
          continue;
        }
        const { source, creator, tags } = file.metadata;
        const existing =
          !current.revision || (!previous && current.storage === "unreadable")
            ? this.tags(id, path)
            : [];
        this.transaction(() => {
          this.credits(id, path, source, creator);
          this.db
            .prepare("DELETE FROM tags WHERE library=? AND path=?")
            .run(id, path);
          const add = this.db.prepare("INSERT INTO tags VALUES (?,?,?)");
          for (const tag of new Set([...tags, ...existing]))
            add.run(id, path, tag);
          const merged = existing.some((tag) => !tags.includes(tag));
          this.status(id, path, merged ? "catalog" : "synced", file.digest);
        });
      }
    });
  }
}
