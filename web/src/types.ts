export interface Session {
  setup_required: boolean;
  authenticated: boolean;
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
