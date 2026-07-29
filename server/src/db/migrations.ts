export const migrations = [
  {
    version: 1,
    sql: `
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS app_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        schema_version INTEGER NOT NULL,
        setup_completed_at TEXT
      );
      INSERT OR IGNORE INTO app_state(id, schema_version) VALUES (1, 0);
      CREATE TABLE IF NOT EXISTS auth (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        is_secret INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(namespace, key)
      );
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        mode TEXT NOT NULL,
        current_step TEXT NOT NULL,
        overall_status TEXT NOT NULL,
        step_status_json TEXT NOT NULL,
        article_version INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        published_at TEXT
      );
      CREATE TABLE IF NOT EXISTS materials (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        original_name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        original_path TEXT NOT NULL,
        text_path TEXT,
        sha256 TEXT NOT NULL,
        status TEXT NOT NULL,
        confirmed INTEGER NOT NULL DEFAULT 1,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS step_runs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        step TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        status TEXT NOT NULL,
        input_hash TEXT,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        error_code TEXT,
        error_message TEXT
      );
      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        step_run_id TEXT REFERENCES step_runs(id) ON DELETE SET NULL,
        type TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        superseded_at TEXT
      );
      CREATE TABLE IF NOT EXISTS illustrations (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        order_index INTEGER NOT NULL,
        anchor TEXT NOT NULL,
        type TEXT NOT NULL,
        style TEXT NOT NULL,
        palette TEXT,
        prompt_path TEXT,
        image_path TEXT,
        status TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        progress INTEGER NOT NULL DEFAULT 0,
        heartbeat_at TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        error TEXT
      );
      CREATE TABLE IF NOT EXISTS job_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(job_id, seq)
      );
      CREATE TABLE IF NOT EXISTS publish_attempts (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        media_id TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(project_id, content_hash, status)
      );
      CREATE INDEX IF NOT EXISTS idx_materials_project ON materials(project_id);
      CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs(project_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_events_job ON job_events(job_id, seq);
    `
  },
  {
    // v2 is intentionally reserved for the commercial-license workstream.
    version: 3,
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        display_name TEXT NOT NULL DEFAULT '',
        is_disabled INTEGER NOT NULL DEFAULT 0,
        project_limit INTEGER NOT NULL DEFAULT 10,
        job_concurrency_limit INTEGER NOT NULL DEFAULT 2,
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK (role IN ('admin','user'))
      );

      CREATE TABLE IF NOT EXISTS invite_codes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        created_by TEXT NOT NULL,
        max_uses INTEGER NOT NULL DEFAULT 1,
        used_count INTEGER NOT NULL DEFAULT 0,
        bind_email TEXT,
        expires_at TEXT,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_invite_codes_code ON invite_codes(code);

      ALTER TABLE projects ADD COLUMN user_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, updated_at DESC);

      ALTER TABLE jobs ADD COLUMN user_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON jobs(user_id, status);

      CREATE TABLE settings_new (
        user_id TEXT NOT NULL,
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        is_secret INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY(user_id, namespace, key)
      );
      INSERT INTO settings_new(user_id, namespace, key, value, is_secret, updated_at)
        SELECT '__unclaimed__', namespace, key, value, is_secret, updated_at FROM settings;
      DROP TABLE settings;
      ALTER TABLE settings_new RENAME TO settings;
    `
  }
] as const;
