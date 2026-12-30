import type { DatabaseSync } from "node:sqlite";

// Keep the callback synchronous so filesystem or network waits never hold a write lock.
export function transaction(db: DatabaseSync, write: () => void) {
  db.exec("BEGIN IMMEDIATE");
  try {
    write();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
