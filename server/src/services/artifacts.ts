import { randomUUID } from "node:crypto";
import type { StudioDatabase } from "../db/database.js";
import { sha256 } from "../lib/files.js";

export class ArtifactService {
  constructor(private readonly db: StudioDatabase) {}

  record(
    projectId: string,
    type: string,
    relativePath: string,
    content: string | Uint8Array,
    metadata: Record<string, unknown> = {},
    stepRunId: string | null = null
  ): string {
    const id = randomUUID();
    this.db.raw
      .prepare(
        "UPDATE artifacts SET superseded_at=? WHERE project_id=? AND type=? AND superseded_at IS NULL"
      )
      .run(new Date().toISOString(), projectId, type);
    this.db.raw
      .prepare(
        "INSERT INTO artifacts(id,project_id,step_run_id,type,relative_path,sha256,metadata_json,created_at) VALUES(?,?,?,?,?,?,?,?)"
      )
      .run(
        id,
        projectId,
        stepRunId,
        type,
        relativePath,
        sha256(content),
        JSON.stringify(metadata),
        new Date().toISOString()
      );
    return id;
  }

  latest(
    projectId: string,
    type: string
  ): { relative_path: string; metadata_json: string; sha256: string } | undefined {
    return this.db.raw
      .prepare(
        "SELECT relative_path,metadata_json,sha256 FROM artifacts WHERE project_id=? AND type=? AND superseded_at IS NULL ORDER BY created_at DESC LIMIT 1"
      )
      .get(projectId, type) as
      { relative_path: string; metadata_json: string; sha256: string } | undefined;
  }

  list(projectId: string): Record<string, unknown>[] {
    return this.db.raw
      .prepare(
        "SELECT id,type,relative_path,sha256,metadata_json,created_at,superseded_at FROM artifacts WHERE project_id=? ORDER BY created_at DESC"
      )
      .all(projectId) as Record<string, unknown>[];
  }
}
