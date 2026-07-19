export const PIPELINE_STEPS = [
  "materials",
  "writing",
  "images",
  "formatting",
  "publishing"
] as const;
export type PipelineStep = (typeof PIPELINE_STEPS)[number];
export type StepStatus =
  | "not_started"
  | "queued"
  | "running"
  | "awaiting_user"
  | "succeeded"
  | "failed"
  | "skipped"
  | "stale";

export type ProjectMode = "step" | "auto";

export interface StepState {
  status: StepStatus;
  updated_at: string;
  message?: string;
}

export type StepStateMap = Record<PipelineStep, StepState>;

export interface ProjectRecord {
  id: string;
  title: string;
  mode: ProjectMode;
  current_step: PipelineStep;
  overall_status: string;
  step_status_json: string;
  article_version: number;
  created_at: string;
  updated_at: string;
  published_at: string | null;
}

export interface JobEventPayload {
  id?: number;
  job_id: string;
  project_id: string;
  step: PipelineStep;
  type: string;
  progress: number;
  message: string;
  payload?: Record<string, unknown>;
  timestamp: string;
}

export interface AppErrorShape {
  code: string;
  message: string;
  action?: string;
  retryable?: boolean;
  details?: Record<string, unknown>;
  statusCode?: number;
}
