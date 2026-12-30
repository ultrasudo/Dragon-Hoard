import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { maxPreviews, type PreviewBytes, type PreviewTarget } from "./artwork";

function owner(target: PreviewTarget) {
  return "pack" in target ? ["pack", target.pack] : ["asset", target.path];
}

// Images are independent of the read-only library. Query their IDs for
// gallery pages and read the binary data only when a preview is visible.
export class PreviewStore {
  constructor(private db: DatabaseSync) {
    db.exec(`
 CREATE TABLE IF NOT EXISTS previews(
  id TEXT PRIMARY KEY, library TEXT NOT NULL, kind TEXT NOT NULL,
  owner TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 0,
  thumb BLOB NOT NULL, image BLOB NOT NULL
 );
 CREATE TABLE IF NOT EXISTS preview_only (
   library TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY(library,path)
 );
 CREATE TABLE IF NOT EXISTS preview_sources (
   preview TEXT PRIMARY KEY REFERENCES previews(id) ON DELETE CASCADE,
   path TEXT NOT NULL
 );
 CREATE INDEX IF NOT EXISTS preview_owner ON previews(library,kind,owner);
 CREATE TRIGGER IF NOT EXISTS remove_pack_previews AFTER DELETE ON packs
 BEGIN
  DELETE FROM previews WHERE library=OLD.library AND kind='pack' AND owner=OLD.id;
 END;
 `);
  }
  hiddenPaths(library: string) {
    return new Set(
      this.db
        .prepare("SELECT path FROM preview_only WHERE library=?")
        .all(library)
        .map((row) => String(row.path)),
    );
  }
  sources(library: string, target: PreviewTarget) {
    return new Set(
      this.db
        .prepare(
          `SELECT path FROM preview_sources JOIN previews ON previews.id=preview
 WHERE library=? AND kind=? AND owner=?`,
        )
        .all(library, ...owner(target))
        .map((row) => String(row.path)),
    );
  }
  private transaction(write: () => void) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      write();
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  private setHidden(library: string, paths: string[], hidden: boolean) {
    const statement = this.db.prepare(
      hidden
        ? "INSERT OR IGNORE INTO preview_only(library,path) VALUES (?,?)"
        : "DELETE FROM preview_only WHERE library=? AND path=?",
    );
    for (const path of paths) statement.run(library, path);
  }
  visibility(library: string, paths: string[], hidden: boolean) {
    this.transaction(() => this.setHidden(library, paths, hidden));
  }
  // Decode before taking the write lock. Recheck membership and capacity
  // here so concurrent editors cannot leave a partially hidden batch.
  addFromLibrary(
    library: string,
    target: PreviewTarget,
    images: Map<string, PreviewBytes>,
    hide: boolean,
  ) {
    this.transaction(() => {
      const used = this.sources(library, target);
      if (this.ids(library, target).length + images.size > maxPreviews)
        throw new Error("Too many previews");
      if (
        "pack" in target &&
        !this.db
          .prepare("SELECT 1 FROM packs WHERE library=? AND id=?")
          .get(library, target.pack)
      )
        throw new Error("Pack no longer available");
      const link = this.db.prepare(
        "INSERT INTO preview_sources(preview,path) VALUES(?,?)",
      );
      for (const [path, bytes] of images) {
        if (used.has(path)) throw new Error("Duplicate preview");
        const id = this.insert(library, target, bytes);
        link.run(id, path);
      }
      if (hide) this.setHidden(library, [...images.keys()], true);
    });
  }
  ids(library: string, target: PreviewTarget) {
    return this.db
      .prepare(
        "SELECT id FROM previews WHERE library=? AND kind=? AND owner=? ORDER BY priority DESC,rowid",
      )
      .all(library, ...owner(target))
      .map((row) => String(row.id));
  }
  read(library: string, id: string, thumb: boolean) {
    return this.db
      .prepare(
        "SELECT " +
          (thumb ? "thumb" : "image") +
          " AS data FROM previews WHERE library=? AND id=?",
      )
      .get(library, id)?.data as Uint8Array | undefined;
  }
  add(library: string, target: PreviewTarget, bytes: PreviewBytes) {
    if (this.ids(library, target).length >= maxPreviews)
      throw new Error("Too many previews");
    return this.insert(library, target, bytes);
  }
  private insert(library: string, target: PreviewTarget, bytes: PreviewBytes) {
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO previews(id,library,kind,owner,thumb,image) VALUES(?,?,?,?,?,?)",
      )
      .run(id, library, ...owner(target), bytes.thumb, bytes.image);
    return id;
  }
  change(library: string, target: PreviewTarget, id: string, action: string) {
    if (!this.ids(library, target).includes(id))
      throw new Error("Unknown preview");
    if (action === "remove") {
      this.db.prepare("DELETE FROM previews WHERE id=?").run(id);
    } else if (action === "cover") {
      this.db
        .prepare(
          "UPDATE previews SET priority=(id=?) WHERE library=? AND kind=? AND owner=?",
        )
        .run(id, library, ...owner(target));
    } else throw new Error("Unknown action");
  }
}
