export interface Session {
  setup_required: boolean;
  authenticated: boolean;
  user: {
    id: string;
    email: string;
    role: "admin" | "user";
    displayName: string;
  } | null;
}

export interface AdminUser {
  id: string;
  email: string;
  role: "admin" | "user";
  displayName: string;
  is_disabled: number;
  project_limit: number;
  job_concurrency_limit: number;
  created_at: string;
  last_login_at: string | null;
  project_count: number;
  active_job_count: number;
}

export interface InviteCode {
  id: string;
  code: string;
  max_uses: number;
  used_count: number;
  bind_email: string | null;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
  status: "available" | "exhausted" | "expired" | "revoked";
}

export interface StepState {
  status: string;
  updated_at: string;
  message?: string;
}
export interface Project {
  id: string;
  title: string;
  mode: "step" | "auto";
  current_step: string;
  overall_status: string;
  article_version: number;
  created_at: string;
  updated_at: string;
  steps: Record<string, StepState>;
  materials?: Array<Record<string, unknown>>;
  illustrations?: Array<Record<string, unknown>>;
  jobs?: Array<Record<string, unknown>>;
  artifacts?: Array<Record<string, unknown>>;
  article?: { markdown: string; titles: TitleResult | null };
}

export interface TitleResult {
  strategy: Record<string, unknown>;
  titles: Array<{ id: string; title: string; type: string; reason: string; score: number }>;
  recommended_id: string;
  selected_id?: string | null;
}

export interface JobEvent {
  id?: number;
  type: string;
  progress: number;
  message: string;
  step: string;
  payload?: Record<string, unknown>;
}
