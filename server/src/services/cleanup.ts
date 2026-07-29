import { appendFile } from "node:fs/promises";
import { readdir, rm, stat } from "node:fs/promises";
import type { Dirent } from "node:fs";
import path from "node:path";
import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import { projectRoot } from "../lib/files.js";
import type { ProjectService } from "./projects.js";

export interface CleanupResult {
  ranAt: string;
  retentionDays: number;
  /** 库中命中保留期、待删的项目数。 */
  expired: number;
  /** 实际从库中删除的项目数。 */
  deleted: number;
  /** 库中已无对应行、仅剩在磁盘上的孤儿目录数（崩溃/中断残留）。 */
  orphans: number;
  /** 删除文件回收的字节数。 */
  freedBytes: number;
  deletedIds: string[];
}

const PROJECT_ID_RE = /^[a-f0-9-]{36}$/;
const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

/**
 * 项目自动清理。
 *
 * 推送到草稿箱后，项目中间产物（封面/配图/排版/日志等）价值已不大；保留一定天数后
 * 删除项目以回收磁盘。删除走 {@link ProjectService.remove}（删库行 + 删目录），库的级联删除
 * 会把 materials / artifacts / illustrations / jobs 等子表一并清掉，保证文件与库一致。
 *
 * 保留判定：最后活动时间 = MAX(updated_at, COALESCE(published_at, updated_at))，
 * 早于「现在 − 保留天数」即过期（updated_at 始终非空，published_at 可空时退化为 updated_at）。
 * 两者都是 ISO8601 Z 字符串，字典序即时间序，可直接比较。
 */
export class CleanupService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig,
    private readonly projects: ProjectService,
    /** 删除项目前摘掉其排队任务（同进程内有效；独立脚本里为空操作）。 */
    private readonly cancelJobsForProject: (projectId: string) => void = () => {}
  ) {}

  /** 返回最后活动时间早于 cutoffIso 的项目。 */
  listExpired(cutoffIso: string): Array<{ id: string; user_id: string; title: string }> {
    // 注意：SQLite 标量 MAX(x,y) 在任一参数为 NULL 时返回 NULL（区别于聚合 MAX 忽略 NULL），
    // published_at 可空，故用 COALESCE 兜底为 updated_at，确保 NULL 草稿也能正确判定。
    return this.db.raw
      .prepare(
        `SELECT id, user_id, title FROM projects
         WHERE user_id IS NOT NULL
           AND MAX(updated_at, COALESCE(published_at, updated_at)) < ?
         ORDER BY updated_at ASC`
      )
      .all(cutoffIso) as Array<{ id: string; user_id: string; title: string }>;
  }

  async runOnce(): Promise<CleanupResult> {
    const retentionDays = this.config.projectRetentionDays;
    const result: CleanupResult = {
      ranAt: new Date().toISOString(),
      retentionDays,
      expired: 0,
      deleted: 0,
      orphans: 0,
      freedBytes: 0,
      deletedIds: []
    };

    if (retentionDays <= 0) {
      await this.log(`跳过：PROJECT_RETENTION_DAYS=${retentionDays}（已禁用清理）`);
      return result;
    }
    if (this.running) {
      await this.log("跳过：上一轮清理仍在进行");
      return result;
    }

    this.running = true;
    try {
      const cutoff = new Date(Date.now() - retentionDays * MS_PER_DAY).toISOString();
      const expired = this.listExpired(cutoff);
      result.expired = expired.length;
      for (const { id, user_id: userId } of expired) {
        // 先统计目录占用再删，用于汇报释放空间；projects.remove 会再删一次目录。
        result.freedBytes += await this.dirSize(projectRoot(this.config.dataDir, id));
        this.cancelJobsForProject(id);
        await this.projects.remove(userId, id);
        result.deleted++;
        result.deletedIds.push(id);
      }

      // 回收孤儿目录：磁盘上仍是 uuid 形态、但库中已无对应行的项目（崩溃/中断残留）。
      result.orphans += await this.sweepOrphans((freed) => (result.freedBytes += freed));

      if (result.deleted > 0 || result.orphans > 0) {
        // WAL 模式下，DELETE 只把页标记空闲，wal 文件也会膨胀；这里把 WAL 折回主库并截断，
        // 再 VACUUM 重写文件，才能真正把空间归还给操作系统。
        this.db.raw.pragma("wal_checkpoint(TRUNCATE)");
        this.db.raw.exec("VACUUM");
      }

      await this.log(
        `完成：过期项目 ${result.deleted}/${result.expired}，孤儿目录 ${result.orphans}` +
          `，释放 ${(result.freedBytes / 1024 / 1024).toFixed(2)} MiB` +
          `（保留期 ${retentionDays} 天）`
      );
      return result;
    } finally {
      this.running = false;
    }
  }

  /** 启动进程内定时扫描。启动后 1 分钟跑一次，之后按 cleanupIntervalHours 周期执行。 */
  start(): void {
    if (!this.config.cleanupEnabled) {
      void this.log("进程内定时清理未启用（CLEANUP_ENABLED=false）");
      return;
    }
    if (this.timer) return;
    const intervalMs = Math.max(this.config.cleanupIntervalHours, 1) * MS_PER_HOUR;
    const initial = setTimeout(() => {
      void this.runOnce();
    }, 60_000);
    initial.unref?.();
    this.timer = setInterval(() => {
      void this.runOnce();
    }, intervalMs);
    this.timer.unref?.();
    void this.log(
      `已启用：启动 1 分钟后首跑，之后每 ${this.config.cleanupIntervalHours} 小时一次` +
        `，保留期 ${this.config.projectRetentionDays} 天`
    );
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async sweepOrphans(onRemoved: (freed: number) => void): Promise<number> {
    const projectsDir = path.join(this.config.dataDir, "projects");
    let entries: Dirent[];
    try {
      entries = await readdir(projectsDir, { withFileTypes: true });
    } catch {
      return 0;
    }
    const known = new Set(
      (this.db.raw.prepare("SELECT id FROM projects").all() as Array<{ id: string }>).map(
        (r) => r.id
      )
    );
    let count = 0;
    for (const entry of entries) {
      if (!entry.isDirectory() || !PROJECT_ID_RE.test(entry.name) || known.has(entry.name))
        continue;
      const orphanRoot = path.join(projectsDir, entry.name);
      onRemoved(await this.dirSize(orphanRoot));
      await rm(orphanRoot, { recursive: true, force: true });
      count++;
    }
    return count;
  }

  private async dirSize(target: string): Promise<number> {
    let total = 0;
    let entries: Dirent[];
    try {
      entries = await readdir(target, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      const full = path.join(target, entry.name);
      if (entry.isDirectory()) {
        total += await this.dirSize(full);
      } else if (entry.isFile()) {
        try {
          total += (await stat(full)).size;
        } catch {
          /* 文件被并发删除等，忽略 */
        }
      }
    }
    return total;
  }

  private async log(message: string): Promise<void> {
    const line = `[${new Date().toISOString()}] ${message}\n`;
    console.log(`[cleanup] ${message}`);
    try {
      await appendFile(path.join(this.config.dataDir, "cleanup.log"), line, "utf8");
    } catch {
      /* 写日志失败不影响清理本身 */
    }
  }
}
