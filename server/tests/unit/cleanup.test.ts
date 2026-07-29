import { existsSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig, type AppConfig } from "../../src/config.js";
import { StudioDatabase } from "../../src/db/database.js";
import type { StudioDatabase as StudioDbType } from "../../src/db/database.js";
import { ensureProjectLayout } from "../../src/lib/files.js";
import { CleanupService } from "../../src/services/cleanup.js";
import { ProjectService } from "../../src/services/projects.js";

const DAY = 86_400_000;
const iso = (daysAgo: number): string => new Date(Date.now() - daysAgo * DAY).toISOString();

const IDS = {
  a: "11111111-1111-4111-8111-111111111111", // 过期：8 天前发布
  b: "22222222-2222-4222-8222-222222222222", // 保留：3 天前活跃
  c: "33333333-3333-4333-8333-333333333333", // 保留：10 天前更新但 2 天前发布
  d: "44444444-4444-4444-8444-444444444444" // 过期：10 天前草稿未动
} as const;

function insertProject(
  db: StudioDbType,
  id: string,
  updatedDaysAgo: number,
  publishedDaysAgo: number | null
): void {
  db.raw
    .prepare(
      `INSERT INTO projects(id,title,mode,current_step,overall_status,step_status_json,created_at,updated_at,published_at)
       VALUES(?,?,?,?,?,?,?,?,?)`
    )
    .run(
      id,
      `t-${id}`,
      "step",
      "materials",
      "draft",
      "{}",
      iso(updatedDaysAgo),
      iso(updatedDaysAgo),
      publishedDaysAgo === null ? null : iso(publishedDaysAgo)
    );
}

describe("cleanup retention", () => {
  let dir: string;
  let db: StudioDbType;
  let projects: ProjectService;
  let cleanup: CleanupService;
  let config: AppConfig;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "cleanup-"));
    config = {
      ...loadConfig({ dataDir: dir, databasePath: path.join(dir, "studio.sqlite") }),
      projectRetentionDays: 5,
      cleanupEnabled: false,
      cleanupIntervalHours: 6
    };
    db = new StudioDatabase(config.databasePath);
    const timestamp = new Date().toISOString();
    db.raw
      .prepare(
        `INSERT INTO users(
          id,email,password_hash,role,display_name,is_disabled,project_limit,
          job_concurrency_limit,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        "cleanup-user",
        "cleanup@example.test",
        "unused",
        "user",
        "",
        0,
        10,
        2,
        timestamp,
        timestamp
      );
    projects = new ProjectService(db, config);
    cleanup = new CleanupService(db, config, projects);
    // 造库行 + 对应目录（含一个孤儿目录：磁盘有、库无）。
    insertProject(db, IDS.a, 10, 8);
    insertProject(db, IDS.b, 3, null);
    insertProject(db, IDS.c, 10, 2);
    insertProject(db, IDS.d, 10, null);
    db.raw.prepare("UPDATE projects SET user_id='cleanup-user'").run();
    await Promise.all([
      ensureProjectLayout(dir, IDS.a),
      ensureProjectLayout(dir, IDS.b),
      ensureProjectLayout(dir, IDS.c),
      ensureProjectLayout(dir, IDS.d),
      mkdir(path.join(dir, "projects", "55555555-5555-4555-8555-555555555555"), { recursive: true })
    ]);
    await writeFile(path.join(dir, "projects", IDS.a, "writing", "x.md"), "data");
  });

  afterAll(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("picks projects whose last activity (max of updated/published) exceeds retention", () => {
    const cutoff = new Date(Date.now() - 5 * DAY).toISOString();
    const expired = cleanup.listExpired(cutoff).map((row) => row.id);
    expect(expired.sort()).toEqual([IDS.a, IDS.d].sort());
  });

  it("deletes expired projects from db and disk, keeps the rest, and sweeps orphans", async () => {
    const result = await cleanup.runOnce();
    expect(result.deleted).toBe(2);
    expect(result.deletedIds.sort()).toEqual([IDS.a, IDS.d].sort());
    expect(result.orphans).toBe(1);
    expect(result.freedBytes).toBeGreaterThan(0);

    const remaining = db.raw.prepare("SELECT id FROM projects").all() as Array<{ id: string }>;
    expect(remaining.map((r) => r.id).sort()).toEqual([IDS.b, IDS.c].sort());

    expect(existsSync(path.join(dir, "projects", IDS.a))).toBe(false);
    expect(existsSync(path.join(dir, "projects", IDS.d))).toBe(false);
    expect(existsSync(path.join(dir, "projects", "55555555-5555-4555-8555-555555555555"))).toBe(
      false
    );
    expect(existsSync(path.join(dir, "projects", IDS.b))).toBe(true);
  });

  it("is a no-op when retention is disabled (<=0)", async () => {
    const disabled = new CleanupService(db, { ...config, projectRetentionDays: 0 }, projects);
    const before = (db.raw.prepare("SELECT COUNT(*) n FROM projects").get() as { n: number }).n;
    const result = await disabled.runOnce();
    expect(result.deleted).toBe(0);
    const after = (db.raw.prepare("SELECT COUNT(*) n FROM projects").get() as { n: number }).n;
    expect(after).toBe(before);
  });
});
