import type { DatabaseSync } from "node:sqlite";
import type { Library } from "../library";
import { archiveVersion, inspectArchive, type ArchiveSummary } from "./reader";

// Keep only small summaries. Selecting an existing archive indexes it without
// opening every large archive on a network drive at startup.
export class ArchiveStore {
  constructor(private db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS archives (
      library TEXT NOT NULL, path TEXT NOT NULL, summary TEXT NOT NULL,
      PRIMARY KEY(library,path)
    )`);
  }

  summaries(library: string) {
    const summaries = new Map<string, ArchiveSummary>();
    for (const row of this.db
      .prepare("SELECT path,summary FROM archives WHERE library=?")
      .iterate(library))
      summaries.set(String(row.path), JSON.parse(String(row.summary)));
    return summaries;
  }

  async inspect(library: Library, path: string, signal: AbortSignal) {
    const saved = this.db
      .prepare("SELECT summary FROM archives WHERE library=? AND path=?")
      .get(library.id, path);
    const cached: ArchiveSummary | undefined =
      saved && JSON.parse(String(saved.summary));
    if (library.drive && !library.drive.online && cached) return cached;
    const file = library.synology
      ? await library.mediaFile(path)
      : await library.assertFile(path);
    if (cached && cached.version === (await archiveVersion(file)))
      return cached;
    if (cached)
      this.db
        .prepare("DELETE FROM archives WHERE library=? AND path=?")
        .run(library.id, path);
    const { summary } = await inspectArchive(file, signal);
    this.db
      .prepare(
        "INSERT OR REPLACE INTO archives(library,path,summary) VALUES(?,?,?)",
      )
      .run(library.id, path, JSON.stringify(summary));
    return summary;
  }
}
