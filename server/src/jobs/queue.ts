import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type { StudioDatabase } from "../db/database.js";
import { AppError } from "../lib/errors.js";
import type { JobEventPayload, PipelineStep } from "../types.js";

export type JobRunner = (context: {
  jobId: string;
  projectId: string;
  userId: string;
  emit: (event: Omit<JobEventPayload, "job_id" | "project_id" | "timestamp">) => void;
}) => Promise<void>;

interface QueuedJob {
  id: string;
  userId: string;
  projectId: string;
  kind: string;
  runner: JobRunner;
}

export class JobQueue {
  private readonly queue: QueuedJob[] = [];
  private active = false;
  readonly events = new EventEmitter();

  constructor(private readonly db: StudioDatabase) {
    this.db.raw
      .prepare(
        "UPDATE jobs SET status='failed_recoverable', finished_at=?, error='服务重启中断，可从最近成功步骤重试' WHERE status IN ('queued','running')"
      )
      .run(new Date().toISOString());
  }

  enqueue(userId: string, projectId: string, kind: string, runner: JobRunner): string {
    const user = this.db.raw
      .prepare("SELECT job_concurrency_limit FROM users WHERE id=? AND is_disabled=0")
      .get(userId) as { job_concurrency_limit: number } | undefined;
    if (!user) throw new AppError({ code: "AUTH_REQUIRED", message: "请先登录", statusCode: 401 });
    const active = (
      this.db.raw
        .prepare(
          "SELECT COUNT(*) AS count FROM jobs WHERE user_id=? AND status IN ('queued','running')"
        )
        .get(userId) as { count: number }
    ).count;
    if (active >= user.job_concurrency_limit)
      throw new AppError({
        code: "USER_JOB_LIMIT",
        message: `并发任务已达到上限（${user.job_concurrency_limit} 个）`,
        action: "请等待已有任务完成后重试。",
        retryable: true,
        statusCode: 429
      });
    const id = randomUUID();
    const timestamp = new Date().toISOString();
    this.db.raw
      .prepare(
        `INSERT INTO jobs(id,user_id,project_id,kind,status,progress,created_at)
         VALUES(?,?,?,?,?,?,?)`
      )
      .run(id, userId, projectId, kind, "queued", 0, timestamp);
    this.queue.push({ id, userId, projectId, kind, runner });
    void this.drain();
    return id;
  }

  // 删除项目前调用：把内存队列里属于该项目的待执行任务摘掉，避免项目已删 runner 还在跑、
  // 调用 ensureProjectLayout 把目录又建出来。已落库的 jobs 行由 projects 的级联删除清理。
  // 注意：当前正在执行（已 shift 出队列）的任务无法从这里取消，但单用户手动删除场景下极少并发。
  cancelForProject(projectId: string): void {
    const remaining = this.queue.filter((job) => job.projectId !== projectId);
    if (remaining.length === this.queue.length) return;
    this.queue.length = 0;
    this.queue.push(...remaining);
  }

  private async drain(): Promise<void> {
    if (this.active) return;
    this.active = true;
    try {
      while (this.queue.length) {
        const job = this.queue.shift();
        if (!job) break;
        const started = new Date().toISOString();
        this.db.raw
          .prepare("UPDATE jobs SET status='running', started_at=?, heartbeat_at=? WHERE id=?")
          .run(started, started, job.id);
        this.emit(job.id, job.projectId, {
          step: "materials",
          type: "job.started",
          progress: 0,
          message: `${job.kind} 已开始`
        });
        try {
          await job.runner({
            jobId: job.id,
            projectId: job.projectId,
            userId: job.userId,
            emit: (event) => this.emit(job.id, job.projectId, event)
          });
          const finished = new Date().toISOString();
          this.db.raw
            .prepare(
              "UPDATE jobs SET status='succeeded', progress=100, heartbeat_at=?, finished_at=? WHERE id=?"
            )
            .run(finished, finished, job.id);
          this.emit(job.id, job.projectId, {
            step: this.kindStep(job.kind),
            type: "job.succeeded",
            progress: 100,
            message: "任务完成"
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : "未知错误";
          const finished = new Date().toISOString();
          this.db.raw
            .prepare(
              "UPDATE jobs SET status='failed', heartbeat_at=?, finished_at=?, error=? WHERE id=?"
            )
            .run(finished, finished, message, job.id);
          this.emit(job.id, job.projectId, {
            step: this.kindStep(job.kind),
            type: "job.failed",
            progress: 100,
            message: "任务失败",
            payload: { error: message }
          });
        }
      }
    } finally {
      this.active = false;
    }
  }

  private kindStep(kind: string): PipelineStep {
    if (kind.includes("write")) return "writing";
    if (kind.includes("cover") || kind.includes("illustration")) return "images";
    if (kind.includes("format")) return "formatting";
    if (kind.includes("publish")) return "publishing";
    return "materials";
  }

  emit(
    jobId: string,
    projectId: string,
    event: Omit<JobEventPayload, "job_id" | "project_id" | "timestamp">
  ): void {
    const row = this.db.raw
      .prepare("SELECT COALESCE(MAX(seq),0)+1 AS seq FROM job_events WHERE job_id=?")
      .get(jobId) as { seq: number };
    const timestamp = new Date().toISOString();
    const payload: JobEventPayload = { ...event, job_id: jobId, project_id: projectId, timestamp };
    const result = this.db.raw
      .prepare(
        "INSERT INTO job_events(job_id,seq,event_type,payload_json,created_at) VALUES(?,?,?,?,?)"
      )
      .run(jobId, row.seq, event.type, JSON.stringify(payload), timestamp);
    payload.id = Number(result.lastInsertRowid);
    this.db.raw
      .prepare("UPDATE jobs SET progress=?, heartbeat_at=? WHERE id=?")
      .run(event.progress, timestamp, jobId);
    this.events.emit(jobId, payload);
  }

  get(userId: string, jobId: string): Record<string, unknown> {
    const job = this.db.raw.prepare("SELECT * FROM jobs WHERE id=?").get(jobId) as
      Record<string, unknown> | undefined;
    if (!job || job.user_id !== userId)
      throw new AppError({ code: "JOB_NOT_FOUND", message: "任务不存在", statusCode: 404 });
    return job;
  }

  eventHistory(jobId: string, afterId = 0): JobEventPayload[] {
    const rows = this.db.raw
      .prepare("SELECT id,payload_json FROM job_events WHERE job_id=? AND id>? ORDER BY id")
      .all(jobId, afterId) as Array<{ id: number; payload_json: string }>;
    return rows.map((row) => ({
      ...(JSON.parse(row.payload_json) as JobEventPayload),
      id: row.id
    }));
  }
}
