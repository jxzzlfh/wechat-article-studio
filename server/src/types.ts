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
  user_id: string | null;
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

export type UserRole = "admin" | "user";

export interface UserRecord {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  display_name: string;
  is_disabled: number;
  project_limit: number;
  job_concurrency_limit: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  displayName: string;
  projectLimit: number;
  jobConcurrencyLimit: number;
  csrf: string;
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
