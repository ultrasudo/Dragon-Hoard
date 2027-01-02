import type { Entry } from "./library";
import { mediaType } from "./formats";
import { maxPreviews, maxVideoBytes } from "./limits";
import { transaction } from "./transaction";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { videoId, writeVideo, videoParts } from "./video";
import {
  isVideoPreview,
  viewPattern,
  videoTypes,
  type PreviewBytes,
  type PreviewTarget,
} from "./artwork";

function owner(target: PreviewTarget) {
  return "pack" in target ? ["pack", target.pack] : ["asset", target.path];
}

export type SelectedPreview = PreviewBytes | { video: string };
export interface BlendFrame {
  quality: string;
  image: Uint8Array;
  missing: number;
  names: string[];
}

// Gallery pages list IDs only. Read binary data on demand.
export class PreviewStore {
  private readonly readIds;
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
 CREATE TABLE IF NOT EXISTS imported_previews (
   library TEXT NOT NULL, owner TEXT NOT NULL, path TEXT NOT NULL,
   PRIMARY KEY(library,owner,path)
 );
 CREATE TABLE IF NOT EXISTS preview_video_chunks (
   preview TEXT REFERENCES previews(id) ON DELETE CASCADE,
   part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(preview,part)
 ) WITHOUT ROWID;
 CREATE TABLE IF NOT EXISTS blend_frames (
   library TEXT NOT NULL, owner TEXT NOT NULL, path TEXT NOT NULL, quality TEXT NOT NULL,
   image BLOB NOT NULL, missing INTEGER NOT NULL, names TEXT NOT NULL,
   PRIMARY KEY(library,path,quality)
 );
 DELETE FROM previews WHERE kind='upload' AND CAST(owner AS INTEGER)<unixepoch()-86400;
 CREATE INDEX IF NOT EXISTS preview_owner ON previews(library,kind,owner);
 CREATE TRIGGER IF NOT EXISTS remove_pack_previews AFTER DELETE ON packs
 BEGIN
  DELETE FROM previews WHERE library=OLD.library AND kind='pack' AND owner=OLD.id;
 END;
 `);
    this.readIds = db.prepare(
      "SELECT id FROM previews WHERE library=? AND kind=? AND owner=? ORDER BY priority DESC,rowid",
    );
  }
  // Keep inspector renders separate from the user's gallery. Prefer the
  // selected quality, then the last render until the user requests another.
  blendFrame(
    library: string,
    path: string,
    quality: string,
  ): BlendFrame | undefined {
    const row = this.db
      .prepare(
        `
      SELECT quality,image,missing,names FROM blend_frames
      WHERE library=? AND path=? ORDER BY (quality=?) DESC,rowid DESC LIMIT 1
    `,
      )
      .get(library, path, quality);
    if (!row) return;
    return {
      quality: String(row.quality),
      image: row.image as Uint8Array,
      missing: Number(row.missing),
      names: JSON.parse(String(row.names)),
    };
  }
  forgetBlendFrames(library: string, path: string) {
    this.db
      .prepare("DELETE FROM blend_frames WHERE library=? AND path=?")
      .run(library, path);
  }
  saveBlendFrame(
    library: string,
    owner: string,
    path: string,
    frame: BlendFrame,
  ) {
    this.db
      .prepare(
        `
      INSERT OR REPLACE INTO blend_frames(library,owner,path,quality,image,missing,names)
      VALUES(?,?,?,?,?,?,?)
    `,
      )
      .run(
        library,
        owner,
        path,
        frame.quality,
        frame.image,
        frame.missing,
        JSON.stringify(frame.names),
      );
  }
  // Rebuild the initial gallery from the sidecar on another computer. A
  // preview removed in this catalog stays removed on subsequent rescans.
  linkImports(library: string, entries: Entry[]) {
    const linked = this.db.prepare(
      "SELECT 1 FROM imported_previews WHERE library=? AND owner=? AND path=?",
    );
    const remember = this.db.prepare(
      "INSERT OR IGNORE INTO imported_previews VALUES(?,?,?)",
    );
    const attach = this.db.prepare("INSERT INTO preview_sources VALUES(?,?)");
    for (const { path, files, savedViews } of entries) {
      if (!files?.previews.length && !savedViews?.length) continue;
      const pending = [
        ...(files?.previews ?? []),
        ...(savedViews ?? []),
      ].filter((file) => !linked.get(library, path, file));
      if (!pending.length) continue;
      transaction(this.db, () => {
        const existing = this.sources(library, { path });
        let room = maxPreviews - this.ids(library, { path }).length;
        for (const file of pending) {
          if (!room) break;
          if (!remember.run(library, path, file).changes || existing.has(file))
            continue;
          const type = mediaType(file);
          const image = videoTypes.includes(type)
            ? this.insert(library, { path }, { video: type })
            : this.insert(library, { path }, { linked: true });
          attach.run(image, file);
          room--;
        }
      });
    }
  }

  imageSource(library: string, id: string) {
    return this.db
      .prepare(
        "SELECT path FROM preview_sources JOIN previews ON preview=id WHERE library=? AND id=?",
      )
      .get(library, id)?.path as string | undefined;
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

  private setHidden(library: string, paths: string[], hidden: boolean) {
    const statement = this.db.prepare(
      hidden
        ? "INSERT OR IGNORE INTO preview_only(library,path) VALUES (?,?)"
        : "DELETE FROM preview_only WHERE library=? AND path=?",
    );
    for (const path of paths) statement.run(library, path);
  }
  visibility(library: string, paths: string[], hidden: boolean) {
    transaction(this.db, () => this.setHidden(library, paths, hidden));
  }
  private checkTarget(library: string, target: PreviewTarget, count: number) {
    if (this.ids(library, target).length + count > maxPreviews)
      throw new Error("Too many previews");
    if (
      "pack" in target &&
      !this.db
        .prepare("SELECT 1 FROM packs WHERE library=? AND id=?")
        .get(library, target.pack)
    )
      throw new Error("Pack no longer available");
  }
  // Validate files before taking the write lock. Recheck membership and
  // capacity here so competing edits cannot leave a partially hidden batch.
  addFromLibrary(
    library: string,
    target: PreviewTarget,
    selection: Map<string, SelectedPreview>,
    hide: boolean,
  ) {
    transaction(this.db, () => {
      const used = this.sources(library, target);
      this.checkTarget(library, target, selection.size);
      const link = this.db.prepare(
        "INSERT INTO preview_sources(preview,path) VALUES(?,?)",
      );
      for (const [path, bytes] of selection) {
        if (used.has(path)) throw new Error("Duplicate preview");
        const id = this.insert(library, target, bytes);
        link.run(id, path);
        if ("path" in target && viewPattern.exec(path)?.[1] === target.path)
          this.db
            .prepare("INSERT OR IGNORE INTO imported_previews VALUES(?,?,?)")
            .run(library, target.path, path);
      }
      if (hide) this.setHidden(library, [...selection.keys()], true);
    });
  }
  ids(library: string, target: PreviewTarget) {
    return this.readIds
      .all(library, ...owner(target))
      .map((row) => String(row.id));
  }
  read(library: string, id: string, thumb: boolean) {
    return this.db
      .prepare(
        "SELECT " +
          (thumb && !id.endsWith(".png") ? "thumb" : "image") +
          " AS data FROM previews WHERE library=? AND id=?",
      )
      .get(library, id)?.data as Uint8Array | undefined;
  }
  add(library: string, target: PreviewTarget, bytes: PreviewBytes) {
    return transaction(this.db, () => {
      this.checkTarget(library, target, 1);
      return this.insert(library, target, bytes);
    });
  }
  // Embedded PNGs are already thumbnails. Keep a single copy per owner
  // so removing the source package cannot break an extracted asset's art.
  addEmbedded(
    library: string,
    pack: string,
    images: Map<string, Uint8Array>,
    artwork?: Uint8Array,
  ) {
    if (!images.size && !artwork) return;
    transaction(this.db, () => {
      this.checkTarget(library, { pack }, 1);
      let cover: Uint8Array | undefined;
      for (const [path, png] of images) {
        cover ??= png;
        if (!this.ids(library, { path }).length)
          this.insert(library, { path }, { png });
      }
      if (artwork)
        this.insert(library, { pack }, { thumb: artwork, image: artwork });
      else if (cover) this.insert(library, { pack }, { png: cover });
    });
  }

  private insert(
    library: string,
    target: PreviewTarget,
    bytes: SelectedPreview | { png: Uint8Array } | { linked: true },
  ) {
    const id =
      "video" in bytes
        ? videoId(bytes.video)
        : "linked" in bytes
          ? "file-" + randomUUID()
          : randomUUID() + ("png" in bytes ? ".png" : "");
    const empty = Buffer.alloc(0);
    this.db
      .prepare(
        "INSERT INTO previews(id,library,kind,owner,thumb,image) VALUES(?,?,?,?,?,?)",
      )
      .run(
        id,
        library,
        ...owner(target),
        "thumb" in bytes ? bytes.thumb : empty,
        "png" in bytes ? bytes.png : "image" in bytes ? bytes.image : empty,
      );
    return id;
  }
  async addVideo(
    library: string,
    target: PreviewTarget,
    type: string,
    body: AsyncIterable<Buffer>,
    size: number,
    signal: AbortSignal,
  ) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > maxVideoBytes)
      throw new Error("Invalid video size");
    this.checkTarget(library, target, 1);
    const id = videoId(type);
    this.db
      .prepare(
        "INSERT INTO previews(id,library,kind,owner,thumb,image) VALUES(?,?,'upload',unixepoch(),X'',X'')",
      )
      .run(id, library);
    try {
      await writeVideo(this.db, id, body, size, signal);
      transaction(this.db, () => {
        this.checkTarget(library, target, 1);
        this.db
          .prepare("UPDATE previews SET kind=?, owner=? WHERE id=?")
          .run(...owner(target), id);
      });
    } catch (error) {
      this.db.prepare("DELETE FROM previews WHERE id=?").run(id);
      throw error;
    }
  }
  video(library: string, id: string) {
    const row = this.db
      .prepare(
        `
      SELECT path FROM previews LEFT JOIN preview_sources ON preview=id
      WHERE library=? AND id=? AND kind IN ('asset','pack')
    `,
      )
      .get(library, id);
    if (!row) throw new Error("Unknown preview");
    if (typeof row.path === "string") return { path: row.path };
    const size = Number(
      this.db
        .prepare(
          "SELECT sum(length(data)) AS size FROM preview_video_chunks WHERE preview=?",
        )
        .get(id)?.size,
    );
    return {
      size,
      parts: (start: number, end: number) =>
        videoParts(this.db, id, start, end),
    };
  }
  change(library: string, target: PreviewTarget, id: string, action: string) {
    if (!this.ids(library, target).includes(id))
      throw new Error("Unknown preview");
    if (action === "remove") {
      this.db.prepare("DELETE FROM previews WHERE id=?").run(id);
    } else if (action === "cover" && !isVideoPreview(id)) {
      this.db
        .prepare(
          "UPDATE previews SET priority=(id=?) WHERE library=? AND kind=? AND owner=?",
        )
        .run(id, library, ...owner(target));
    } else throw new Error("Unknown action");
  }
}
