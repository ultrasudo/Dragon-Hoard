import { randomUUID } from "node:crypto";
import { lstat } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import type { Library } from "../library";
import { packageCover } from "./cover";
import { transaction } from "../transaction";
import {
  readPackage,
  UnityError,
  type UnityItem,
  type UnityManifest,
} from "./package";

export interface UnitySummary {
  library: string;
  version: string;
  count: number;
  cover: string | null;
}

export async function signature(file: string) {
  const stat = await lstat(file, { bigint: true });
  if (!stat.isFile()) throw new UnityError("Package unavailable.", 404);
  // Re-inspect older cached manifests once the package is available again.
  return ["v2", stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(
    "/",
  );
}

// The gallery reads summaries only. Keep manifests and embedded artwork
// available across restarts, including when the original NAS is offline.
export class UnityStore {
  constructor(private db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS unity_packages (
        library TEXT NOT NULL, path TEXT NOT NULL, version TEXT PRIMARY KEY,
        signature TEXT NOT NULL, count INTEGER NOT NULL, cover TEXT,
        items TEXT NOT NULL, UNIQUE(library,path)
      );
      CREATE TABLE IF NOT EXISTS unity_previews (
        version TEXT REFERENCES unity_packages(version) ON DELETE CASCADE,
        guid TEXT NOT NULL, image BLOB NOT NULL, PRIMARY KEY(version,guid)
      );
    `);
  }
  summary(library: string, path: string) {
    return this.db
      .prepare(
        "SELECT library,version,count,cover FROM unity_packages WHERE library=? AND path=?",
      )
      .get(library, path) as unknown as UnitySummary | undefined;
  }
  image(library: string, path: string, version: string, guid: string) {
    return this.db
      .prepare(
        `SELECT image FROM unity_previews JOIN unity_packages USING(version)
        WHERE library=? AND path=? AND version=? AND guid=?`,
      )
      .get(library, path, version, guid)?.image as Uint8Array | undefined;
  }

  async forExtraction(library: Library, path: string, version: string) {
    const saved = this.db
      .prepare(
        "SELECT signature,items FROM unity_packages WHERE library=? AND path=? AND version=?",
      )
      .get(library.id, path, version);
    const file =
      saved && (await library.mediaFile(path).catch(() => undefined));
    if (!saved || !file || saved.signature !== (await signature(file)))
      throw new UnityError(
        "Package changed or unavailable. Reopen it before extracting.",
        409,
      );
    return {
      file,
      stamp: saved.signature,
      items: JSON.parse(String(saved.items)) as UnityItem[],
    };
  }

  async inspect(
    library: Library,
    path: string,
    signal: AbortSignal,
  ): Promise<UnityManifest> {
    const saved = this.db
      .prepare(
        "SELECT signature,version,items FROM unity_packages WHERE library=? AND path=?",
      )
      .get(library.id, path);
    const file = await library.mediaFile(path).catch(() => undefined);
    const stamp = file && (await signature(file));
    if (
      saved &&
      (saved.signature === stamp || (!file && library.drive?.online === false))
    ) {
      return {
        version: String(saved.version),
        items: JSON.parse(String(saved.items)),
      };
    }
    if (!file || !stamp)
      throw new UnityError(
        "Connect the drive or keep this package offline to inspect it.",
        404,
      );
    const {
      items,
      previews,
      cover: thumbnail,
    } = await readPackage(file, signal);
    if ((await signature(file)) !== stamp)
      throw new UnityError("Package changed while reading. Reopen it.", 409);
    signal.throwIfAborted();
    const version = randomUUID();
    const cover = thumbnail
      ? packageCover
      : (items.find((item) => item.preview && !item.folder)?.guid ?? null);
    const count = items.filter((item) => !item.folder).length;
    transaction(this.db, () => {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO unity_packages(library,path,version,signature,count,cover,items)
        VALUES (?,?,?,?,?,?,?)`,
        )
        .run(
          library.id,
          path,
          version,
          stamp,
          count,
          cover,
          JSON.stringify(items),
        );
      const insert = this.db.prepare(
        "INSERT INTO unity_previews(version,guid,image) VALUES(?,?,?)",
      );
      if (thumbnail) insert.run(version, packageCover, thumbnail);
      for (const [guid, image] of previews) insert.run(version, guid, image);
    });
    return { version, items };
  }
}
