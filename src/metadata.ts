import { assetPaths, companions, type AssetFiles } from "./assetFiles";
import { linkedHdris } from "./hdri";
import { transaction } from "./transaction";
import type { DatabaseSync } from "node:sqlite";
import type { Entry, Library, Listing } from "./library";
import {
  creatorLimit,
  licenseLimit,
  sourceLimit,
  type AssetDetails,
  type MetadataStorage,
} from "./assetDetails";
import {
  field,
  MetadataError,
  decodeSidecar,
  maxSidecarBytes,
  readSidecar,
  withAssetLock,
  publishSidecar,
  restoreSidecar,
  SidecarConflict,
  writeSidecar,
  type PortableMetadata,
} from "./sidecar";

export class MetadataStore {
  private queue = Promise.resolve();

  private readonly readDetails;
  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS asset_metadata (
        library TEXT NOT NULL, path TEXT NOT NULL,
        source TEXT NOT NULL, creator TEXT NOT NULL, revision INTEGER NOT NULL,
        PRIMARY KEY(library,path)
      );
      CREATE TABLE IF NOT EXISTS asset_files (
        library TEXT NOT NULL, path TEXT NOT NULL, files TEXT NOT NULL,
        PRIMARY KEY(library,path)
      );
      CREATE TABLE IF NOT EXISTS metadata_files (
        library TEXT NOT NULL, path TEXT NOT NULL,
        storage TEXT NOT NULL, digest TEXT,
        PRIMARY KEY(library,path)
      );
    `);
    if (
      !db
        .prepare(
          "SELECT 1 FROM pragma_table_info('asset_metadata') WHERE name='license'",
        )
        .get()
    )
      db.exec(
        "ALTER TABLE asset_metadata ADD COLUMN license TEXT NOT NULL DEFAULT ''",
      );
    this.readDetails = db.prepare(
      `
      SELECT source,creator,license,revision,storage FROM asset_metadata
      LEFT JOIN metadata_files USING (library,path)
      WHERE library=? AND path=?`,
    );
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

  get(library: string, path: string): AssetDetails {
    const row = this.readDetails.get(library, path);
    return {
      source: String(row?.source ?? ""),
      creator: String(row?.creator ?? ""),
      license: String(row?.license ?? ""),
      revision: Number(row?.revision ?? 0),
      storage: (row?.storage ?? (row ? "catalog" : "none")) as MetadataStorage,
    };
  }

  // Group only files explicitly listed by an available primary. Orphaned
  // files stay visible so a missing main file never hides the originals.
  groupFiles(library: string, entries: Entry[]) {
    const rows = this.db
      .prepare("SELECT path,files FROM asset_files WHERE library=?")
      .all(library);
    if (!rows.length) return entries;
    const byPath = new Map(entries.map((entry) => [entry.path, entry]));
    const grouped = new Set<string>();
    const links = new Map<string, Entry>();
    for (const row of rows) {
      const entry = byPath.get(String(row.path));
      if (!entry) continue;
      const files = assetPaths(entry.path, JSON.parse(String(row.files)));
      if (files.licenseFile && !byPath.has(files.licenseFile))
        delete files.licenseFile;
      entry.files = files;
      for (const path of companions(files)) grouped.add(path);
      if (files.model)
        for (const card of linkedHdris(entry, byPath))
          links.set(card.path, card);
    }
    const visible: Entry[] = [];
    for (const entry of entries) {
      if (!grouped.has(entry.path)) visible.push(entry);
      else {
        const card = links.get(entry.path);
        if (card) {
          // Resolve after every sidecar has been read. Inheritance is a
          // view of the parent, never a copy in the HDRI's sidecar.
          if (entry.files?.licenseFile)
            card.files!.licenseFile = entry.files.licenseFile;
          else if (!this.get(library, entry.path).license) {
            card.hdri!.inheritedLicense = true;
            const owner = byPath.get(card.hdri!.owner);
            if (owner?.files?.licenseFile)
              card.files!.licenseFile = owner.files.licenseFile;
          }
          visible.push(card);
        }
      }
    }
    return visible;
  }

  creditsForCopy(library: string, path: string): PortableMetadata | undefined {
    const { creator, source, license } = this.get(library, path);
    const tags = this.tags(library, path);
    if (creator || source || license || tags.length)
      return { version: 1, creator, source, license, tags };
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
    license = "",
  ) {
    this.db
      .prepare(
        `
      INSERT INTO asset_metadata(library,path,source,creator,license,revision) VALUES(?,?,?,?,?,1)
      ON CONFLICT(library,path) DO UPDATE SET
        source=excluded.source, creator=excluded.creator, license=excluded.license, revision=revision+1
    `,
      )
      .run(library, path, source, creator, license);
  }

  searchFields(library: string) {
    const fields = new Map<string, string>();
    for (const row of this.db
      .prepare(
        "SELECT path,source,creator,license FROM asset_metadata WHERE library=?",
      )
      .iterate(library)) {
      fields.set(
        String(row.path),
        [row.source, row.creator, row.license].join("\0"),
      );
    }
    return fields;
  }

  async save(library: Library, path: string, value: Record<string, unknown>) {
    if (value?.id !== library.id)
      throw new MetadataError("Library changed. Refresh to continue.");
    const source = field(value.source, sourceLimit);
    const creator = field(value.creator, creatorLimit);
    const license =
      value.license === undefined
        ? undefined
        : field(value.license, licenseLimit);
    return this.serial(async () => {
      const file = await library.assertFile(path);
      await this.persist(library.id, path, file, () => {
        const current = this.get(library.id, path);
        if (current.revision !== value.revision)
          throw new MetadataError(
            "These details changed. Refresh before saving.",
          );
        this.credits(
          library.id,
          path,
          source,
          creator,
          license ?? current.license,
        );
      });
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
    transaction(this.db, () => {
      edit();
      this.status(library, path, "catalog", previous);
    });
    const data = this.portable(library, path);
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

  portable(library: string, path: string): PortableMetadata {
    const { source, creator, license } = this.get(library, path);
    const files = this.db
      .prepare("SELECT files FROM asset_files WHERE library=? AND path=?")
      .get(library, path)?.files;
    return {
      files: files ? JSON.parse(String(files)) : undefined,
      version: 1,
      source,
      creator,
      license: license || undefined,
      tags: this.tags(library, path),
    };
  }

  // Stage uploads before entering this section. Serialize the final file moves
  // with metadata edits here and with other clients via the sidecar lock.
  editFiles<T>(
    library: Library,
    path: string,
    work: (
      save: (
        files: AssetFiles,
        credits:
          Pick<PortableMetadata, "source" | "creator" | "license"> | undefined,
        updatePreviews: () => void,
      ) => Promise<void>,
    ) => Promise<T>,
  ) {
    return this.serial(async () => {
      const file = await library.assertFile(path);
      const id = library.id;
      return withAssetLock(file, async () => {
        const disk = await readSidecar(file);
        const previous = this.digest(id, path);
        if ((disk?.digest ?? null) !== previous) throw new SidecarConflict();
        return work(async (files, credits, updatePreviews) => {
          const data = { ...this.portable(id, path), ...credits, files };
          const digest = await publishSidecar(file, data, previous);
          try {
            transaction(this.db, () => {
              this.credits(id, path, data.source, data.creator, data.license);
              this.db
                .prepare("INSERT OR REPLACE INTO asset_files VALUES(?,?,?)")
                .run(id, path, JSON.stringify(files));
              this.status(id, path, "synced", digest);
              updatePreviews();
            });
          } catch (error) {
            await restoreSidecar(file, digest, disk?.bytes);
            throw error;
          }
        });
      });
    });
  }

  restore(library: Library, listing: Listing) {
    return this.serial(async () => {
      const { id } = library;
      let disconnected = false;
      const restoreOne = async ({ path, name }: Entry) => {
        const current = this.get(id, path);
        const previous = this.digest(id, path);
        let file;
        try {
          file = library.synology
            ? decodeSidecar(
                await library.synology.sidecar(path, maxSidecarBytes),
                name,
              )
            : await readSidecar(await library.assertFile(path));
        } catch {
          if (library.synology && !(await library.synology.available())) {
            disconnected = true;
            return;
          }
          if (!current.revision) this.credits(id, path, "", "");
          const pending =
            current.storage === "catalog" || current.storage === "conflict";
          this.status(id, path, pending ? "conflict" : "unreadable", previous);
          return;
        }
        if (!file) return;
        if (file.digest === previous) {
          if (current.storage === "missing" || current.storage === "unreadable")
            this.status(id, path, "synced", previous);
          return;
        }
        if (
          current.revision &&
          (current.storage === "catalog" || current.storage === "conflict")
        ) {
          this.status(id, path, "conflict", previous);
          return;
        }
        const { source, creator, license, tags, files } = file.metadata;
        const existing =
          !current.revision || (!previous && current.storage === "unreadable")
            ? this.tags(id, path)
            : [];
        transaction(this.db, () => {
          this.credits(id, path, source, creator, license);
          if (files)
            this.db
              .prepare("INSERT OR REPLACE INTO asset_files VALUES(?,?,?)")
              .run(id, path, JSON.stringify(files));
          else
            this.db
              .prepare("DELETE FROM asset_files WHERE library=? AND path=?")
              .run(id, path);
          this.db
            .prepare("DELETE FROM tags WHERE library=? AND path=?")
            .run(id, path);
          const add = this.db.prepare("INSERT INTO tags VALUES (?,?,?)");
          for (const tag of new Set([...tags, ...existing]))
            add.run(id, path, tag);
          const merged = existing.some((tag) => !tags.includes(tag));
          this.status(id, path, merged ? "catalog" : "synced", file.digest);
        });
      };
      if (listing.sidecars.size) {
        const batch: Promise<void>[] = [];
        for (const entry of listing.entries) {
          if (!listing.sidecars.has(entry.path)) continue;
          if (!library.synology) {
            await restoreOne(entry);
            continue;
          }
          batch.push(restoreOne(entry));
          if (batch.length === 4) {
            await Promise.all(batch);
            if (disconnected) return false;
            batch.length = 0;
          }
        }
        await Promise.all(batch);
        if (disconnected) return false;
      }
      for (const row of this.db
        .prepare(
          "SELECT path,digest FROM metadata_files WHERE library=? AND storage='synced'",
        )
        .all(id)) {
        if (!listing.sidecars.has(String(row.path)))
          this.status(id, String(row.path), "missing", String(row.digest));
      }
      return true;
    });
  }
}
