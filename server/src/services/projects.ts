import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import { ensureProjectLayout, projectRoot } from "../lib/files.js";
import { AppError } from "../lib/errors.js";
import {
  PIPELINE_STEPS,
  type PipelineStep,
  type ProjectMode,
  type ProjectRecord,
  type StepStateMap,
  type StepStatus
} from "../types.js";

const now = (): string => new Date().toISOString();

export function initialSteps(): StepStateMap {
  return Object.fromEntries(
    PIPELINE_STEPS.map((step) => [step, { status: "not_started", updated_at: now() }])
  ) as StepStateMap;
}

export function serializeProject(project: ProjectRecord): Record<string, unknown> {
  const { user_id: _userId, ...publicProject } = project;
  void _userId;
  return {
    ...publicProject,
    steps: JSON.parse(project.step_status_json) as StepStateMap,
    step_status_json: undefined
  };
}

export class ProjectService {
  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig
  ) {}

  async create(userId: string, title: string, mode: ProjectMode = "step"): Promise<ProjectRecord> {
    const user = this.db.raw
      .prepare("SELECT project_limit FROM users WHERE id=? AND is_disabled=0")
      .get(userId) as { project_limit: number } | undefined;
    if (!user) throw new AppError({ code: "AUTH_REQUIRED", message: "请先登录", statusCode: 401 });
    const count = (
      this.db.raw.prepare("SELECT COUNT(*) AS count FROM projects WHERE user_id=?").get(userId) as {
        count: number;
      }
    ).count;
    if (count >= user.project_limit)
      throw new AppError({
        code: "USER_PROJECT_LIMIT",
        message: `项目数量已达到上限（${user.project_limit} 个）`,
        action: "请删除不再需要的项目，或联系管理员调整配额。",
        statusCode: 403
      });
    const id = randomUUID();
    const timestamp = now();
    await ensureProjectLayout(this.config.dataDir, id);
    this.db.raw
      .prepare(
        `INSERT INTO projects(
          id,user_id,title,mode,current_step,overall_status,step_status_json,created_at,updated_at
        ) VALUES(?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        userId,
        title.trim() || "未命名创作",
        mode,
        "materials",
        "draft",
        JSON.stringify(initialSteps()),
        timestamp,
        timestamp
      );
    return this.get(userId, id);
  }

  list(userId: string): ProjectRecord[] {
    return this.db.raw
      .prepare("SELECT * FROM projects WHERE user_id=? ORDER BY updated_at DESC")
      .all(userId) as ProjectRecord[];
  }

  get(userId: string, id: string): ProjectRecord {
    const project = this.db.raw.prepare("SELECT * FROM projects WHERE id = ?").get(id) as
      ProjectRecord | undefined;
    if (!project || project.user_id !== userId)
      throw new AppError({ code: "PROJECT_NOT_FOUND", message: "项目不存在", statusCode: 404 });
    return project;
  }

  update(
    userId: string,
    id: string,
    input: { title?: string | undefined; mode?: ProjectMode | undefined }
  ): ProjectRecord {
    const project = this.get(userId, id);
    this.db.raw
      .prepare("UPDATE projects SET title=?, mode=?, updated_at=? WHERE id=?")
      .run(input.title?.trim() || project.title, input.mode ?? project.mode, now(), id);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    this.get(userId, id);
    const root = projectRoot(this.config.dataDir, id);
    this.db.raw.prepare("DELETE FROM projects WHERE id = ?").run(id);
    await rm(root, { recursive: true, force: true });
  }

  setStep(
    userId: string,
    id: string,
    step: PipelineStep,
    status: StepStatus,
    message?: string
  ): void {
    const project = this.get(userId, id);
    const steps = JSON.parse(project.step_status_json) as StepStateMap;
    steps[step] = { status, updated_at: now(), ...(message ? { message } : {}) };
    const currentIndex = PIPELINE_STEPS.indexOf(step);
    const nextStep = PIPELINE_STEPS[Math.min(currentIndex + 1, PIPELINE_STEPS.length - 1)] ?? step;
    const currentStep = status === "succeeded" || status === "awaiting_user" ? nextStep : step;
    const overall =
      status === "failed"
        ? "failed"
        : step === "publishing" && status === "succeeded"
          ? "published"
          : "draft";
    this.db.raw
      .prepare(
        "UPDATE projects SET current_step=?, overall_status=?, step_status_json=?, updated_at=?, published_at=CASE WHEN ?='published' THEN ? ELSE published_at END WHERE id=?"
      )
      .run(currentStep, overall, JSON.stringify(steps), now(), overall, now(), id);
  }

  markDownstreamStale(userId: string, id: string, after: PipelineStep): void {
    const project = this.get(userId, id);
    const steps = JSON.parse(project.step_status_json) as StepStateMap;
    const index = PIPELINE_STEPS.indexOf(after);
    for (const step of PIPELINE_STEPS.slice(index + 1)) {
      if (steps[step].status !== "not_started")
        steps[step] = {
          status: "stale",
          updated_at: now(),
          message: "上游内容已更新，需要重新运行"
        };
    }
    this.db.raw
      .prepare("UPDATE projects SET step_status_json=?, updated_at=? WHERE id=?")
      .run(JSON.stringify(steps), now(), id);
  }
}
