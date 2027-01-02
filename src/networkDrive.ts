import { NetworkInbox } from "./inbox";
import { OfflineFiles } from "./offlineFiles";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, realpathSync } from "node:fs";
import { opendir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Library, Listing } from "./library";
import type { ThumbnailMode } from "./artwork";
import { preparePreview, thumbnail } from "./thumbnails";
import type { Synology, SynologyLocation } from "./synology";

export interface DriveStatus {
  synology?: SynologyLocation;
  directory: string;
  online: boolean;
  scannedAt: number;
  revision: number;
  count: number;
  bytes: number;
}

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

// Keep the last successful scan and thumbnails separate from the NAS.
// This database can be opened before the OS has mounted the drive.
export class NetworkDrive {
  readonly copies: OfflineFiles;
  readonly inbox: NetworkInbox;
  private db: DatabaseSync;
  private scannedAt = 0;
  private hadFiles = false;
  private dirty = false;
  online = false;
  constructor(
    readonly directory: string,
    cacheFolder: string,
    private synology?: Synology,
  ) {
    if (
      !isAbsolute(directory) ||
      !isAbsolute(cacheFolder) ||
      contains(directory, cacheFolder) ||
      contains(cacheFolder, directory)
    )
      throw new Error("Choose a drive outside the local cache.");
    mkdirSync(cacheFolder, { recursive: true });
    const local = realpathSync(cacheFolder);
    if (contains(directory, local) || contains(local, directory))
      throw new Error("The cache must be separate from the network drive.");
    this.db = new DatabaseSync(join(local, "network.sqlite"));
    this.inbox = new NetworkInbox(directory);
    this.copies = new OfflineFiles(this.db, join(local, "files"));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS snapshot (
        id INTEGER PRIMARY KEY CHECK(id=1), saved INTEGER NOT NULL,
        entries TEXT NOT NULL, skipped INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS thumbnails(path TEXT UNIQUE, data BLOB NOT NULL, scanned INTEGER NOT NULL);
    `);
    if (
      !this.db
        .prepare(
          "SELECT 1 FROM pragma_table_info('thumbnails') WHERE name='scanned'",
        )
        .get()
    )
      this.db.exec(
        "ALTER TABLE thumbnails ADD COLUMN scanned INTEGER NOT NULL DEFAULT 0",
      );
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS refresh_local_image AFTER INSERT ON copies BEGIN
        UPDATE thumbnails SET scanned=0 WHERE path=NEW.path;
      END;
      CREATE TRIGGER IF NOT EXISTS refresh_remote_image AFTER DELETE ON copies BEGIN
        UPDATE thumbnails SET scanned=0 WHERE path=OLD.path;
      END;
      CREATE TRIGGER IF NOT EXISTS refresh_local_maps AFTER INSERT ON copies BEGIN
        UPDATE thumbnails SET scanned=0 WHERE path IN ('/hdri/' || NEW.path, '/displacement/' || NEW.path);
      END;
      CREATE TRIGGER IF NOT EXISTS refresh_remote_maps AFTER DELETE ON copies BEGIN
        UPDATE thumbnails SET scanned=0 WHERE path IN ('/hdri/' || OLD.path, '/displacement/' || OLD.path);
      END;
      CREATE TRIGGER IF NOT EXISTS refresh_local_panorama AFTER INSERT ON copies BEGIN
        UPDATE thumbnails SET scanned=0 WHERE path='/tonemapped/' || NEW.path;
      END;
      CREATE TRIGGER IF NOT EXISTS refresh_remote_panorama AFTER DELETE ON copies BEGIN
        UPDATE thumbnails SET scanned=0 WHERE path='/tonemapped/' || OLD.path;
      END;
    `);
  }

  close() {
    this.db.close();
  }

  invalidate() {
    this.dirty = true;
  }

  // A confirmed deletion can legitimately empty the library. Remove just
  // those paths from the fallback index, so an empty mount or a partial
  // rescan still cannot discard any other files.
  forgetPaths(removed: ReadonlySet<string>) {
    if (!removed.size) return;
    const saved = this.db.prepare("SELECT entries FROM snapshot").get();
    if (!saved) return;
    const entries: Listing["entries"] = JSON.parse(String(saved.entries));
    const remaining = entries.filter((entry) => !removed.has(entry.path));
    if (remaining.length === entries.length) return;
    this.db
      .prepare("UPDATE snapshot SET entries=? WHERE id=1")
      .run(JSON.stringify(remaining));
    this.hadFiles = remaining.length > 0;
  }

  status(): DriveStatus {
    return {
      ...this.copies.summary(),
      revision: this.copies.revision,
      directory: this.synology
        ? this.synology.location.address + this.synology.location.folder
        : this.directory,
      synology: this.synology?.location,
      online: this.online,
      scannedAt: this.scannedAt,
    };
  }

  private async available() {
    // An unmounted Linux share can leave an empty directory behind.
    if (resolve(await realpath(this.directory)) !== resolve(this.directory))
      return false;
    const dir = await opendir(this.directory);
    try {
      return !this.hadFiles || (await dir.read()) !== null;
    } finally {
      await dir.close();
    }
  }

  async check() {
    if (this.synology) return (this.online = await this.synology.available());
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      this.online = await Promise.race([
        this.available().catch(() => false),
        new Promise<boolean>((done) => {
          timer = setTimeout(() => done(false), 3000);
        }),
      ]);
      return this.online;
    } finally {
      clearTimeout(timer);
    }
  }

  async listing(
    library: Library,
    refresh: boolean,
    loadMetadata: (listing: Listing) => Promise<boolean>,
  ): Promise<Listing> {
    const saved = this.db
      .prepare("SELECT saved,entries,skipped FROM snapshot")
      .get();
    this.scannedAt = Number(saved?.saved ?? 0);
    this.hadFiles = !!saved && saved.entries !== "[]";
    let skipped = Number(saved?.skipped ?? 0);
    if ((await this.check()) && (refresh || this.dirty || !saved)) {
      let listing: Listing | undefined;
      try {
        listing = await library.scan();
      } catch {
        this.online = false;
      }
      if (listing) {
        if (this.hadFiles && !listing.entries.length) {
          this.online = false;
        } else if (saved && listing.skipped) {
          // A partial scan must not replace the complete index or mark
          // sidecars as missing. Access to the root may still be fine.
          skipped = listing.skipped;
          await this.check();
        } else if (await loadMetadata(listing)) {
          this.scannedAt = Date.now();
          this.hadFiles = !!listing.entries.length;
          this.db
            .prepare(
              "INSERT OR REPLACE INTO snapshot(id,saved,entries,skipped) VALUES(1,?,?,?)",
            )
            .run(
              this.scannedAt,
              JSON.stringify(listing.entries),
              listing.skipped,
            );
          this.dirty = false;
          return listing;
        } else {
          // A File Station disconnect while reading sidecars also invalidates the scan.
          this.online = false;
        }
      }
    }
    return {
      root: library.root,
      entries: saved ? JSON.parse(String(saved.entries)) : [],
      skipped,
      sidecars: new Set(),
    };
  }

  async thumbnail(
    library: Library,
    path: string,
    signal: AbortSignal,
    mode?: ThumbnailMode,
  ) {
    const key = mode ? "/" + mode + "/" + path : path;
    const saved = this.db
      .prepare("SELECT data,scanned FROM thumbnails WHERE path=?")
      .get(key);
    const stamp = this.scannedAt;
    // Refresh stale thumbnails lazily. A rescan must not evict thumbnails
    // for folders the artist has not revisited before disconnecting.
    const cached = saved?.data;
    if (
      cached instanceof Uint8Array &&
      (saved?.scanned === stamp || !this.online)
    )
      return cached;
    let image: Uint8Array;
    try {
      if (this.synology && this.online && !(await this.copies.find(path))) {
        const bytes = await this.synology.thumbnail(path, signal);
        image = (await preparePreview(bytes, signal)).thumb;
      } else
        image = await thumbnail(await library.mediaFile(path), signal, mode);
    } catch (error) {
      if (cached instanceof Uint8Array && !signal.aborted) return cached;
      throw error;
    }
    if (!signal.aborted && stamp === this.scannedAt) {
      this.db
        .prepare(
          "INSERT OR REPLACE INTO thumbnails(path,data,scanned) VALUES(?,?,?)",
        )
        .run(key, image, stamp);
      this.db.exec(
        "DELETE FROM thumbnails WHERE rowid <= (SELECT rowid FROM thumbnails ORDER BY rowid DESC LIMIT 1 OFFSET 2048)",
      );
    }
    return image;
  }
}
