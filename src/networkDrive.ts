import { OfflineFiles } from "./offlineFiles";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { opendir, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Library, Listing } from "./library";
import { thumbnail } from "./thumbnails";

export interface DriveStatus {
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
  private db: DatabaseSync;
  private scannedAt = 0;
  private hadFiles = false;
  private dirty = false;
  online = false;
  constructor(
    readonly directory: string,
    cacheFolder: string,
  ) {
    if (
      !isAbsolute(directory) ||
      !isAbsolute(cacheFolder) ||
      contains(directory, cacheFolder) ||
      contains(cacheFolder, directory)
    )
      throw new Error("Choose a drive outside the local cache.");
    mkdirSync(cacheFolder, { recursive: true });
    this.db = new DatabaseSync(join(cacheFolder, "network.sqlite"));
    this.copies = new OfflineFiles(this.db, join(cacheFolder, "files"));
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS snapshot (
        id INTEGER PRIMARY KEY CHECK(id=1), saved INTEGER NOT NULL,
        entries TEXT NOT NULL, skipped INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS thumbnails(path TEXT UNIQUE, data BLOB NOT NULL);
    `);
  }

  close() {
    this.db.close();
  }

  invalidate() {
    this.dirty = true;
  }

  status(): DriveStatus {
    return {
      ...this.copies.summary(),
      revision: this.copies.revision,
      directory: this.directory,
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

  async listing(library: Library, refresh: boolean): Promise<Listing> {
    const saved = this.db
      .prepare("SELECT saved,entries,skipped FROM snapshot")
      .get();
    this.scannedAt = Number(saved?.saved ?? 0);
    this.hadFiles = !!saved && saved.entries !== "[]";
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
        } else if (!saved || !listing.skipped) {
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
          this.db.exec("DELETE FROM thumbnails");
          this.dirty = false;
          return listing;
        } else {
          // Keep the last complete catalog if the connection broke mid-scan.
          this.online = false;
        }
      }
    }
    return {
      root: basename(this.directory) || this.directory,
      entries: saved ? JSON.parse(String(saved.entries)) : [],
      skipped: Number(saved?.skipped ?? 0),
      sidecars: new Set(),
      cached: true,
    };
  }

  async thumbnail(library: Library, path: string, signal: AbortSignal) {
    const saved = this.db
      .prepare("SELECT data FROM thumbnails WHERE path=?")
      .get(path);
    if (saved?.data instanceof Uint8Array) return saved.data;
    const stamp = this.scannedAt;
    const image = await thumbnail(await library.mediaFile(path), signal);
    if (!signal.aborted && stamp === this.scannedAt) {
      this.db
        .prepare("INSERT OR REPLACE INTO thumbnails(path,data) VALUES(?,?)")
        .run(path, image);
      this.db.exec(
        "DELETE FROM thumbnails WHERE rowid <= (SELECT rowid FROM thumbnails ORDER BY rowid DESC LIMIT 1 OFFSET 2048)",
      );
    }
    return image;
  }
}
