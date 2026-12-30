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
 CREATE INDEX IF NOT EXISTS preview_owner ON previews(library,kind,owner);
 CREATE TRIGGER IF NOT EXISTS remove_pack_previews AFTER DELETE ON packs
 BEGIN
  DELETE FROM previews WHERE library=OLD.library AND kind='pack' AND owner=OLD.id;
 END;
 `);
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
    this.db
      .prepare(
        "INSERT INTO previews(id,library,kind,owner,thumb,image) VALUES(?,?,?,?,?,?)",
      )
      .run(randomUUID(), library, ...owner(target), bytes.thumb, bytes.image);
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
