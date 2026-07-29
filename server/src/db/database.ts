import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { migrations } from "./migrations.js";

export class StudioDatabase {
  readonly raw: Database.Database;

  constructor(databasePath: string) {
    mkdirSync(path.dirname(databasePath), { recursive: true });
    this.raw = new Database(databasePath);
    this.raw.pragma("journal_mode = WAL");
    this.raw.pragma("foreign_keys = ON");
    this.migrate();
  }

  migrate(): void {
    this.raw.exec(
      "CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id = 1), schema_version INTEGER NOT NULL, setup_completed_at TEXT); INSERT OR IGNORE INTO app_state(id, schema_version) VALUES (1, 0);"
    );
    const row = this.raw.prepare("SELECT schema_version FROM app_state WHERE id = 1").get() as {
      schema_version: number;
    };
    for (const migration of migrations) {
      if (migration.version <= row.schema_version) continue;
      this.raw.transaction(() => {
        this.raw.exec(migration.sql);
        this.raw
          .prepare("UPDATE app_state SET schema_version = ? WHERE id = 1")
          .run(migration.version);
      })();
    }
  }

  close(): void {
    this.raw.close();
  }

  health(): { ok: boolean; schema_version: number } {
    const row = this.raw.prepare("SELECT schema_version FROM app_state WHERE id = 1").get() as {
      schema_version: number;
    };
    return { ok: true, schema_version: row.schema_version };
  }
}
