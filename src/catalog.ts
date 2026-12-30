import { DatabaseSync } from "node:sqlite";
import { assetKind, type Kind } from "./formats";
import type { Library, Entry } from "./library";

export type Asset = Entry & { kind: Kind; tags: string[] };
export interface Gallery {
  root: string;
  id: string;
  assets: Asset[];
  total: number;
  matched: number;
  skipped: number;
  kinds: [Kind, number][];
  tags: [string, number][];
}

export class Catalog {
  private db: DatabaseSync;
  private snapshot?: { library: Library; scan: ReturnType<Library["scan"]> };
  constructor(filename = ":memory:") {
    this.db = new DatabaseSync(filename);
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
    const tag = value.tag
      .trim()
      .replace(/^#+/, "")
      .trim()
      .normalize()
      .toLowerCase();
    if (!tag || tag.length > 48 || /[\x00-\x1f,]/.test(tag)) throw new Error();
    await library.assertFile(path);
    const sql =
      value.action === "add"
        ? "INSERT OR IGNORE INTO tags VALUES(?,?,?)"
        : "DELETE FROM tags WHERE library=? AND path=? AND tag=?";
    this.db.prepare(sql).run(library.id, path, tag);
  }

  async gallery(library: Library, params: URLSearchParams): Promise<Gallery> {
    if (this.snapshot?.library !== library || params.has("refresh")) {
      this.snapshot = { library, scan: library.scan() };
    }
    const { root, entries, skipped } = await this.snapshot.scan;
    const tagsByPath = new Map<string, string[]>();
    for (const row of this.db
      .prepare("SELECT path,tag FROM tags WHERE library=? ORDER BY tag")
      .all(library.id)) {
      const path = String(row.path);
      const list = tagsByPath.get(path) ?? [];
      list.push(String(row.tag));
      tagsByPath.set(path, list);
    }
    const search = params.get("q")?.trim().toLowerCase() ?? "";
    const kind = params.get("kind");
    const filter = params.get("tag");
    const offset = Math.max(0, Number(params.get("offset")) || 0);
    const kinds = new Map<Kind, number>();
    const counts = new Map<string, number>();
    const assets: Asset[] = [];
    let matched = 0;
    for (const entry of entries) {
      const tags = tagsByPath.get(entry.path) ?? [];
      const type = assetKind(entry.name);
      kinds.set(type, (kinds.get(type) ?? 0) + 1);
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
      if ((kind && type !== kind) || (filter && !tags.includes(filter)))
        continue;
      if (
        search &&
        !entry.path.toLowerCase().includes(search) &&
        !tags.some((t) => t.includes(search))
      )
        continue;
      if (matched++ >= offset && assets.length < 60)
        assets.push({ ...entry, kind: type, tags });
    }
    return {
      root,
      id: library.id,
      assets,
      matched,
      total: entries.length,
      skipped,
      kinds: [...kinds].sort(),
      tags: [...counts].sort(),
    };
  }
}
