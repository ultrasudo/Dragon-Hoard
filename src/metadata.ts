import type { DatabaseSync } from "node:sqlite";
import type { Library } from "./library";
import { creatorLimit, sourceLimit, type AssetDetails } from "./assetDetails";

export class MetadataError extends Error {}

function field(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\x00-\x1f]/.test(value)
  )
    throw new MetadataError("Invalid source or creator.");
  return value.trim();
}

export class MetadataStore {
  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS asset_metadata (
        library TEXT NOT NULL, path TEXT NOT NULL,
        source TEXT NOT NULL, creator TEXT NOT NULL, revision INTEGER NOT NULL,
        PRIMARY KEY(library,path)
      )
    `);
  }

  get(library: string, path: string): AssetDetails {
    const row = this.db
      .prepare(
        "SELECT source,creator,revision FROM asset_metadata WHERE library=? AND path=?",
      )
      .get(library, path);
    return {
      source: String(row?.source ?? ""),
      creator: String(row?.creator ?? ""),
      revision: Number(row?.revision ?? 0),
    };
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
    await library.assertFile(path);
    const current = this.get(library.id, path);
    if (current.revision !== value.revision)
      throw new MetadataError("These details changed. Refresh before saving.");
    this.db
      .prepare(
        `
      INSERT INTO asset_metadata(library,path,source,creator,revision) VALUES(?,?,?,?,1)
      ON CONFLICT(library,path) DO UPDATE SET
        source=excluded.source, creator=excluded.creator, revision=revision+1
    `,
      )
      .run(library.id, path, source, creator);
    return this.get(library.id, path);
  }
}
