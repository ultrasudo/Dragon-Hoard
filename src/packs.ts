import { transaction } from "./transaction";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Entry } from "./library";

export interface Pack {
  id: string;
  name: string;
  folder: string | null;
  count: number;
  cover?: string;
  previews: string[];
}

export interface PackOptions {
  folders: string[];
  paths: string[];
  missing: string[];
}

export class PackError extends Error {}

function parent(path: string) {
  return path.slice(0, Math.max(0, path.lastIndexOf("/")));
}

function folders(entries: Entry[]) {
  const result = new Set([""]);
  for (const entry of entries) {
    let dir = parent(entry.path);
    while (!result.has(dir)) {
      result.add(dir);
      dir = parent(dir);
    }
  }
  return result;
}

// Explicit selections override automatic membership. For nested folder
// packs, the closest ancestor wins, including the library root.
export class PackIndex {
  private byFolder = new Map<string, Pack>();
  private byPath = new Map<string, Pack>();
  private byId = new Map<string, Pack>();
  private coverRanks = new Map<string, number>();

  constructor(
    readonly packs: Pack[],
    members: { path: string; pack: string }[],
  ) {
    for (const pack of packs) {
      this.byId.set(pack.id, pack);
      if (pack.folder !== null) this.byFolder.set(pack.folder, pack);
    }
    for (const { path, pack } of members) {
      const owner = this.byId.get(pack);
      if (owner) this.byPath.set(path, owner);
    }
  }

  include(entry: Entry, previewOnly = false) {
    let pack = this.byPath.get(entry.path);
    let dir = parent(entry.path);
    while (!pack) {
      pack = this.byFolder.get(dir);
      if (!dir) break;
      dir = parent(dir);
    }
    if (pack) {
      // A hidden cover still supplies artwork to the pack.
      if (!previewOnly) pack.count++;
      this.findCover(pack, entry);
    }
    return pack;
  }

  private findCover(pack: Pack, entry: Entry) {
    if (pack.folder !== null && pack.folder !== parent(entry.path)) return;
    const image = entry.name.match(/^(.+)\.(png|webp|jpe?g)$/i);
    if (!image) return;
    const names = [
      "cover",
      "folder",
      "front",
      "thumbnail",
      "preview",
      "artwork",
      pack.name.toLowerCase(),
    ];
    const rank = names.indexOf(image[1].toLowerCase());
    if (rank >= 0 && rank < (this.coverRanks.get(pack.id) ?? Infinity)) {
      pack.cover = entry.path;
      this.coverRanks.set(pack.id, rank);
    }
  }
}

export class PackStore {
  constructor(private db: DatabaseSync) {
    db.exec(`
 CREATE TABLE IF NOT EXISTS packs (
   id TEXT PRIMARY KEY, library TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, folder TEXT,
   UNIQUE(library,name), UNIQUE(library,folder)
 );
 CREATE TABLE IF NOT EXISTS pack_members (
   library TEXT NOT NULL, path TEXT NOT NULL,
   pack TEXT NOT NULL REFERENCES packs(id) ON DELETE CASCADE,
   PRIMARY KEY(library,path)
 );
 CREATE INDEX IF NOT EXISTS members_by_pack ON pack_members(pack);
 `);
  }

  index(library: string) {
    const packs = this.db
      .prepare(
        "SELECT id,name,folder,0 AS count FROM packs WHERE library=? ORDER BY name",
      )
      .all(library) as unknown as Pack[];
    const members = this.db
      .prepare("SELECT path,pack FROM pack_members WHERE library=?")
      .all(library) as { path: string; pack: string }[];
    for (const pack of packs) pack.previews = [];
    return new PackIndex(packs, members);
  }

  private members(library: string, pack: string) {
    return this.db
      .prepare("SELECT path FROM pack_members WHERE library=? AND pack=?")
      .all(library, pack)
      .map((row) => String(row.path));
  }

  options(library: string, entries: Entry[], pack: string): PackOptions {
    const paths = this.members(library, pack);
    const available = new Set(entries.map((entry) => entry.path));
    return {
      folders: [...folders(entries)].sort(),
      paths,
      missing: paths.filter((path) => !available.has(path)),
    };
  }

  has(library: string, id: string) {
    return !!this.db
      .prepare("SELECT 1 FROM packs WHERE library=? AND id=?")
      .get(library, id);
  }

  checkAvailable(
    library: string,
    name: string,
    folder: string | null,
    id = "",
  ) {
    if (
      this.db
        .prepare(
          "SELECT 1 FROM packs WHERE library=? AND id<>? AND (name=? OR folder=?)",
        )
        .get(library, id, name, folder)
    )
      throw new PackError(
        "That name or folder already belongs to another pack.",
      );
  }

  change(library: string, entries: Entry[], body: Record<string, unknown>) {
    const { pack, action, folder, paths } = body;
    if (
      pack !== undefined &&
      (typeof pack !== "string" || !this.has(library, pack))
    )
      throw new PackError("Pack unavailable. Refresh the library.");
    if (action === "delete" && typeof pack === "string") {
      this.db
        .prepare("DELETE FROM packs WHERE library=? AND id=?")
        .run(library, pack);
      return;
    }
    const name =
      typeof body.name === "string" ? body.name.trim().normalize() : "";
    if (
      action !== "save" ||
      !name ||
      name.length > 100 ||
      /[\x00-\x1f]/.test(name)
    )
      throw new PackError("Enter a pack name up to 100 characters.");
    if (
      folder !== null &&
      (typeof folder !== "string" || !folders(entries).has(folder))
    )
      throw new PackError("Choose a folder in this library.");
    if (!Array.isArray(paths) || (folder !== null && paths.length))
      throw new PackError("Invalid selection.");
    const id = typeof pack === "string" ? pack : randomUUID();
    this.checkAvailable(library, name, folder, id);
    const valid = new Set(entries.map((entry) => entry.path));
    // Retain existing references while a member is offline or has moved.
    // New selections must still be present in this library.
    if (typeof pack === "string" && folder === null)
      for (const path of this.members(library, pack)) valid.add(path);
    if (paths.some((path) => typeof path !== "string" || !valid.has(path)))
      throw new PackError("An asset is missing. Refresh the library.");
    const insert = this.db.prepare(
      "INSERT INTO pack_members(library,path,pack) VALUES(?,?,?)",
    );
    try {
      transaction(this.db, () => {
        this.db
          .prepare(
            `INSERT INTO packs(id,library,name,folder) VALUES(?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET name=excluded.name,folder=excluded.folder`,
          )
          .run(id, library, name, folder);
        this.db.prepare("DELETE FROM pack_members WHERE pack=?").run(id);
        for (const path of new Set(paths)) insert.run(library, path, id);
      });
      return id;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("pack_members.library")
      )
        throw new PackError(
          "An asset already belongs to another custom pack. Remove it there first.",
        );
      throw error;
    }
  }
}
