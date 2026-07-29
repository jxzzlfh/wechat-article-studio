import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useNavigate,
  useParams
} from "react-router-dom";
import { api, assetUrl, del, patch, post, put } from "./api/client";
import { JobPanel } from "./components/JobPanel";
import { StepRail } from "./components/StepRail";
import type { AdminUser, InviteCode, JobEvent, Project, Session } from "./types";

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const refresh = useCallback(() => api<Session>("/api/auth/session").then(setSession), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  if (!session) return <Splash />;
  if (!session.authenticated)
    return <AuthPage setup={session.setup_required} onSuccess={refresh} />;
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Shell session={session} onLogout={refresh} />}>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route
            path="/admin"
            element={session.user?.role === "admin" ? <AdminPage /> : <Navigate to="/" replace />}
          />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

function Splash() {
  return (
    <main className="center-page">
      <div className="brand-mark">丰</div>
      <p>正在打开创作工作台…</p>
    </main>
  );
}

function AuthPage({ setup, onSuccess }: { setup: boolean; onSuccess: () => Promise<void> }) {
  const [mode, setMode] = useState<"login" | "register">(setup ? "login" : "login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const endpoint = setup
        ? "/api/auth/setup"
        : mode === "register"
          ? "/api/auth/register"
          : "/api/auth/login";
      await post(endpoint, {
        email,
        password,
        ...(mode === "register" ? { invite_code: inviteCode } : {})
      });
      await onSuccess();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth-page">
      <section className="auth-story">
        <div className="brand-mark">丰</div>
        <p className="eyebrow">WECHAT ARTICLE STUDIO</p>
        <h1>
          把一篇文章，
          <br />
          稳稳送到草稿箱。
        </h1>
        <p>素材、创作、配图、排版、推送，五步都看得见，也都能停下来修改。</p>
        <div className="flow-mini">
          <span>素材</span>
          <i /> <span>创作</span>
          <i /> <span>配图</span>
          <i /> <span>排版</span>
          <i /> <span>推送</span>
        </div>
      </section>
      <section className="auth-card">
        <p className="eyebrow">
          {setup ? "首次启动" : mode === "register" ? "邀请码注册" : "欢迎回来"}
        </p>
        <h2>{setup ? "创建管理员账号" : mode === "register" ? "创建你的账号" : "登录工作台"}</h2>
        <p>
          {setup
            ? "第一个账号将成为管理员，并接管升级前已有的项目与设置。"
            : mode === "register"
              ? "使用管理员发给你的邀请码注册。"
              : "使用邮箱和密码进入你的独立创作空间。"}
        </p>
        <form onSubmit={submit}>
          <label>
            邮箱
            <input
              type="email"
              autoFocus
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
            />
          </label>
          <label>
            密码
            <input
              type="password"
              minLength={10}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="至少 10 位"
            />
          </label>
          {!setup && mode === "register" && (
            <label>
              邀请码
              <input
                required
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value)}
                placeholder="粘贴管理员提供的邀请码"
              />
            </label>
          )}
          {error && <div className="error-box">{error}</div>}
          <button className="primary wide" disabled={busy}>
            {busy
              ? "请稍候…"
              : setup
                ? "创建管理员并进入"
                : mode === "register"
                  ? "注册并进入"
                  : "登录"}
          </button>
          {!setup && (
            <button
              type="button"
              className="text-button auth-switch"
              onClick={() => {
                setMode((current) => (current === "login" ? "register" : "login"));
                setError("");
              }}
            >
              {mode === "login" ? "有邀请码？注册新账号" : "已有账号？返回登录"}
            </button>
          )}
        </form>
      </section>
    </main>
  );
}

function Shell({ session, onLogout }: { session: Session; onLogout: () => Promise<void> }) {
  const navigate = useNavigate();
  return (
    <div className="app-shell">
      <header>
        <Link className="brand" to="/">
          <span className="brand-mark small">丰</span>
          <span>
            <b>公众号创作工作台</b>
            <small>内容流水线</small>
          </span>
        </Link>
        <nav>
          <Link to="/">项目</Link>
          <Link to="/settings">设置</Link>
          <details className="user-menu">
            <summary>
              <span>{session.user?.displayName || session.user?.email}</span>
              <small>{session.user?.role === "admin" ? "管理员" : "用户"}</small>
            </summary>
            <div>
              {session.user?.role === "admin" && <Link to="/admin">管理后台</Link>}
              <Link to="/settings">我的 API 设置</Link>
              <button
                className="text-button"
                onClick={async () => {
                  await post("/api/auth/logout");
                  await onLogout();
                  void navigate("/");
                }}
              >
                退出登录
              </button>
            </div>
          </details>
        </nav>
      </header>
      <Outlet />
    </div>
  );
}

type ProjectDialog =
  | { kind: "none" }
  | { kind: "create" }
  | { kind: "rename"; project: Project }
  | { kind: "delete"; project: Project };

function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [error, setError] = useState("");
  const [dialog, setDialog] = useState<ProjectDialog>({ kind: "none" });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState("");
  const navigate = useNavigate();
  const load = useCallback(
    () =>
      api<Project[]>("/api/projects")
        .then(setProjects)
        .catch((cause: Error) => setError(cause.message)),
    []
  );
  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setDraft("");
    setDialogError("");
    setDialog({ kind: "create" });
  };
  const openRename = (project: Project) => {
    setDraft(project.title);
    setDialogError("");
    setDialog({ kind: "rename", project });
  };
  const openDelete = (project: Project) => {
    setDialogError("");
    setDialog({ kind: "delete", project });
  };
  const closeDialog = () => {
    if (busy) return;
    setDialog({ kind: "none" });
    setDialogError("");
  };

  const submitCreate = async () => {
    const title = draft.trim();
    if (!title) {
      setDialogError("请先输入项目名称");
      return;
    }
    setBusy(true);
    setDialogError("");
    try {
      const project = await post<Project>("/api/projects", { title, mode: "step" });
      setDialog({ kind: "none" });
      void navigate(`/projects/${project.id}`);
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : "新建失败");
    } finally {
      setBusy(false);
    }
  };

  const submitRename = async () => {
    if (dialog.kind !== "rename") return;
    const title = draft.trim();
    if (!title) {
      setDialogError("项目名称不能为空");
      return;
    }
    setBusy(true);
    setDialogError("");
    try {
      const updated = await patch<Project>(`/api/projects/${dialog.project.id}`, { title });
      setProjects((current) =>
        current.map((item) => (item.id === updated.id ? { ...item, ...updated } : item))
      );
      setDialog({ kind: "none" });
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : "重命名失败");
    } finally {
      setBusy(false);
    }
  };

  const submitDelete = async () => {
    if (dialog.kind !== "delete") return;
    const targetId = dialog.project.id;
    setBusy(true);
    setDialogError("");
    try {
      await del(`/api/projects/${targetId}`, { confirm: "DELETE" });
      setProjects((current) => current.filter((item) => item.id !== targetId));
      setDialog({ kind: "none" });
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : "删除失败");
    } finally {
      setBusy(false);
    }
  };

  const enterSubmit = () => {
    if (dialog.kind === "create") void submitCreate();
    else if (dialog.kind === "rename") void submitRename();
  };

  return (
    <main className="page projects-page">
      <section className="page-hero">
        <div>
          <p className="eyebrow">CONTENT PIPELINE</p>
          <h1>今天想写点什么？</h1>
          <p>每个项目都会保存素材、文章版本、图片 Prompt、排版和推送记录。</p>
        </div>
        <button className="primary" onClick={openCreate}>
          ＋ 新建项目
        </button>
      </section>
      {error && <div className="error-box">{error}</div>}
      <section className="section-head">
        <div>
          <h2>最近项目</h2>
          <p>{projects.length} 个创作项目</p>
        </div>
      </section>
      <section className="project-grid">
        {projects.map((project) => (
          <div
            className="project-card"
            key={project.id}
            role="link"
            tabIndex={0}
            onClick={() => void navigate(`/projects/${project.id}`)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void navigate(`/projects/${project.id}`);
            }}
          >
            <div className="card-top">
              <StatusPill status={project.overall_status} />
              <div className="card-actions">
                <button
                  type="button"
                  title="重命名"
                  onClick={(event) => {
                    event.stopPropagation();
                    openRename(project);
                  }}
                >
                  重命名
                </button>
                <button
                  type="button"
                  className="danger"
                  title="删除"
                  onClick={(event) => {
                    event.stopPropagation();
                    openDelete(project);
                  }}
                >
                  删除
                </button>
              </div>
            </div>
            <div className="cover-placeholder">
              <span>{project.title.slice(0, 2)}</span>
            </div>
            <h3>{project.title}</h3>
            <div className="mini-steps">
              {Object.entries(project.steps).map(([key, value]) => (
                <i
                  key={key}
                  className={`status-${value.status}`}
                  title={`${key}: ${value.status}`}
                />
              ))}
            </div>
            <small>
              当前：{stepName(project.current_step)} · 版本 {project.article_version} ·{" "}
              {timeAgo(project.updated_at)}
            </small>
          </div>
        ))}
        {!projects.length && (
          <div className="empty-card">
            <div>＋</div>
            <h3>还没有项目</h3>
            <p>从一段素材开始，工作台会陪你走完五步。</p>
          </div>
        )}
      </section>

      {dialog.kind === "create" && (
        <Modal title="新建项目" onClose={closeDialog}>
          <label className="field">
            项目名称
            <input
              autoFocus
              value={draft}
              maxLength={120}
              placeholder="给新项目起个名字"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") enterSubmit();
              }}
            />
          </label>
          {dialogError && <div className="error-box">{dialogError}</div>}
          <div className="actions">
            <button className="secondary" onClick={closeDialog} disabled={busy}>
              取消
            </button>
            <button
              className="primary"
              onClick={() => void submitCreate()}
              disabled={busy || !draft.trim()}
            >
              {busy ? "创建中…" : "确认创建"}
            </button>
          </div>
        </Modal>
      )}

      {dialog.kind === "rename" && (
        <Modal title="重命名项目" onClose={closeDialog}>
          <label className="field">
            项目名称
            <input
              autoFocus
              value={draft}
              maxLength={120}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") enterSubmit();
              }}
            />
          </label>
          {dialogError && <div className="error-box">{dialogError}</div>}
          <div className="actions">
            <button className="secondary" onClick={closeDialog} disabled={busy}>
              取消
            </button>
            <button
              className="primary"
              onClick={() => void submitRename()}
              disabled={busy || !draft.trim()}
            >
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </Modal>
      )}

      {dialog.kind === "delete" && (
        <Modal title="删除项目" onClose={closeDialog}>
          <p>
            确定删除「<b>{dialog.project.title}</b>」吗？
          </p>
          <div className="error-box warning">
            该项目的所有<b>素材、文章版本、封面与配图、排版结果和推送记录</b>
            都会被永久删除，无法恢复。
          </div>
          {dialogError && <div className="error-box">{dialogError}</div>}
          <div className="actions">
            <button className="secondary" onClick={closeDialog} disabled={busy}>
              取消
            </button>
            <button className="primary danger" onClick={() => void submitDelete()} disabled={busy}>
              {busy ? "删除中…" : "确认删除"}
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}

function Modal({
  title,
  onClose,
  children
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

function ProjectPage() {
  const { id = "" } = useParams();
  const [project, setProject] = useState<Project | null>(null);
  const [active, setActive] = useState("materials");
  const [job, setJob] = useState<JobEvent | null>(null);
  const [error, setError] = useState<{ message: string; action?: string } | null>(null);
  const load = useCallback(async () => {
    const value = await api<Project>(`/api/projects/${id}`);
    setProject(value);
    setActive((current) => current || value.current_step);
  }, [id]);
  useEffect(() => {
    void load().catch((cause: Error) => setError({ message: cause.message }));
  }, [load]);
  const start = async (path: string, body: unknown = {}) => {
    setError(null);
    try {
      const result = await post<{ job_id: string }>(path, body);
      watchJob(result.job_id, setJob, load, setError);
    } catch (cause) {
      const value = cause as Error & { action?: string };
      setError({ message: value.message, ...(value.action ? { action: value.action } : {}) });
    }
  };
  if (!project)
    return (
      <main className="page">
        <Splash />
      </main>
    );
  return (
    <main className="project-page">
      <section className="project-heading">
        <Link to="/" className="back-link">
          ← 项目
        </Link>
        <div>
          <input
            className="title-input"
            value={project.title}
            onChange={(event) => setProject({ ...project, title: event.target.value })}
            onBlur={() => void patch(`/api/projects/${id}`, { title: project.title })}
          />
          <p>更新于 {new Date(project.updated_at).toLocaleString("zh-CN")}</p>
        </div>
        <button className="run-all" onClick={() => void start(`/api/projects/${id}/run-all`)}>
          <span>▶</span>
          <b>一键全自动</b>
          <small>从素材跑到草稿箱</small>
        </button>
      </section>
      <StepRail active={active} steps={project.steps} onSelect={setActive} />
      <JobPanel event={job} />
      {error && (
        <div className="error-box floating">
          <b>{error.message}</b>
          {error.action && <span>{error.action}</span>}
        </div>
      )}
      <section className="workbench">
        <div className="work-panel">
          <StepContent step={active} project={project} reload={load} start={start} />
        </div>
        <aside className="preview-panel">
          <PreviewContent step={active} project={project} />
        </aside>
      </section>
    </main>
  );
}

function StepContent({
  step,
  project,
  reload,
  start
}: {
  step: string;
  project: Project;
  reload: () => Promise<void>;
  start: (path: string, body?: unknown) => Promise<void>;
}) {
  if (step === "materials")
    return <MaterialsStep project={project} reload={reload} start={start} />;
  if (step === "writing") return <WritingStep project={project} reload={reload} start={start} />;
  if (step === "images") return <ImagesStep project={project} reload={reload} start={start} />;
  if (step === "formatting") return <FormatStep project={project} start={start} />;
  return <PublishStep project={project} start={start} />;
}

function MaterialsStep({
  project,
  reload,
  start
}: {
  project: Project;
  reload: () => Promise<void>;
  start: (path: string, body?: unknown) => Promise<void>;
}) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [rejections, setRejections] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const allowedExtensions = [".txt", ".md", ".docx", ".pdf"];
  const mergeFiles = (incoming: FileList | File[]) => {
    const accepted: File[] = [];
    const rejected: string[] = [];
    for (const file of Array.from(incoming)) {
      const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? "";
      if (allowedExtensions.includes(extension)) accepted.push(file);
      else rejected.push(file.name);
    }
    setFiles((previous) => [
      ...previous,
      ...accepted.filter(
        (file) =>
          !previous.some((existing) => existing.name === file.name && existing.size === file.size)
      )
    ]);
    setRejections(rejected);
    setError("");
  };
  const upload = async () => {
    if (!text.trim() && files.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      if (text.trim()) form.append("text", text);
      files.forEach((file) => form.append("files", file));
      await api(`/api/projects/${project.id}/materials`, { method: "POST", body: form });
      setText("");
      setFiles([]);
      setRejections([]);
      if (inputRef.current) inputRef.current.value = "";
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存并提取失败，请稍后重试");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PanelTitle
        index="01"
        title="准备素材"
        note="支持粘贴文本，或上传 txt、md、docx、pdf。合计不超过 10 万字符。"
      />
      <label className="field">
        直接粘贴素材
        <textarea
          rows={9}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="粘贴采访记录、观点、参考文章或自己的粗稿…"
        />
      </label>
      <label className="dropzone">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".txt,.md,.docx,.pdf"
          onChange={(event) => event.target.files && mergeFiles(event.target.files)}
        />
        <b>{files.length ? `已选择 ${files.length} 个文件，点击可继续追加` : "点击选择文件"}</b>
        <span>txt · md · docx · pdf，单文件不超过 20MB</span>
      </label>
      {rejections.length > 0 && (
        <div className="error-box">
          不支持的文件：{rejections.join("、")}（仅支持 txt、md、docx、pdf）
        </div>
      )}
      {error && <div className="error-box">{error}</div>}
      {files.length > 0 && (
        <div className="item-list">
          {files.map((file, index) => (
            <div className="list-row" key={`${file.name}-${index}`}>
              <span className="file-icon">{file.name.split(".").pop()?.toUpperCase()}</span>
              <div>
                <b>{file.name}</b>
                <small>{formatBytes(file.size)} · 待上传</small>
              </div>
              <button
                type="button"
                className="link"
                disabled={busy}
                onClick={() => setFiles(files.filter((_, idx) => idx !== index))}
              >
                移除
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="actions">
        <button
          className="secondary"
          disabled={busy || (!text.trim() && files.length === 0)}
          onClick={() => void upload()}
        >
          {busy ? "正在提取…" : "保存并提取"}
        </button>
        <button
          className="primary"
          disabled={!project.materials?.some((item) => item.status === "ready")}
          onClick={() => void start(`/api/projects/${project.id}/materials/analyze`)}
        >
          生成素材要点
        </button>
      </div>
      <h3 className="subhead">已添加素材</h3>
      <div className="item-list">
        {project.materials?.map((item) => (
          <div className="list-row" key={String(item.id)}>
            <span className="file-icon">
              {String(item.original_name).split(".").pop()?.toUpperCase()}
            </span>
            <div>
              <b>{String(item.original_name)}</b>
              <small>
                {formatBytes(Number(item.size))} ·{" "}
                {item.status === "ready" ? "已提取" : String(item.error)}
              </small>
            </div>
            <StatusPill status={String(item.status)} />
          </div>
        ))}
      </div>
    </>
  );
}

function WritingStep({
  project,
  reload,
  start
}: {
  project: Project;
  reload: () => Promise<void>;
  start: (path: string, body?: unknown) => Promise<void>;
}) {
  const titles = project.article?.titles;
  const [selected, setSelected] = useState(titles?.selected_id ?? titles?.recommended_id ?? "");
  const [markdown, setMarkdown] = useState(project.article?.markdown ?? "");
  useEffect(() => {
    setMarkdown(project.article?.markdown ?? "");
  }, [project.article?.markdown]);
  return (
    <>
      <PanelTitle
        index="02"
        title="创作文章"
        note="先生成 3 个不同角度的标题，再按章节生成长文；所有 Prompt 和结果都会留档。"
      />
      <div className="option-row">
        <label>
          目标字数
          <select id="target-words" defaultValue="3000">
            <option>3000</option>
            <option>5000</option>
            <option>8000</option>
          </select>
        </label>
        <button
          className="secondary"
          onClick={() =>
            void start(`/api/projects/${project.id}/write/titles`, { instruction: "" })
          }
        >
          生成 3 个标题
        </button>
      </div>
      {titles && (
        <div className="title-cards">
          {titles.titles.map((title) => (
            <button
              className={selected === title.id ? "selected" : ""}
              key={title.id}
              onClick={() => setSelected(title.id)}
            >
              <span>
                {title.type}
                {title.id === titles.recommended_id && <em>AI 推荐</em>}
              </span>
              <b>{title.title}</b>
              <small>
                {title.reason} · {title.score} 分
              </small>
            </button>
          ))}
        </div>
      )}
      <div className="actions">
        <button
          className="primary"
          disabled={!selected}
          onClick={() =>
            void start(`/api/projects/${project.id}/write/article`, {
              selected_id: selected,
              target_words: Number(
                (document.getElementById("target-words") as HTMLSelectElement)?.value ?? 3000
              )
            })
          }
        >
          生成正文
        </button>
        {markdown && (
          <button
            className="secondary"
            onClick={async () => {
              await patch(`/api/projects/${project.id}/article`, { markdown });
              await reload();
            }}
          >
            保存当前版本
          </button>
        )}
      </div>
      {markdown && (
        <label className="field editor-field">
          Markdown 编辑器
          <textarea
            value={markdown}
            onChange={(event) => setMarkdown(event.target.value)}
            rows={24}
          />
        </label>
      )}
      <PromptArchive projectId={project.id} />
    </>
  );
}

function ImagesStep({
  project,
  reload,
  start
}: {
  project: Project;
  reload: () => Promise<void>;
  start: (path: string, body?: unknown) => Promise<void>;
}) {
  const [presets, setPresets] = useState<{
    cover: Array<Record<string, string>>;
    illustrations: Array<Record<string, string>>;
  } | null>(null);
  const [coverPreset, setCoverPreset] = useState("");
  const [illustrationPreset, setIllustrationPreset] = useState("");
  const [replaceError, setReplaceError] = useState("");
  useEffect(() => {
    void api<typeof presets>("/api/image-presets").then(setPresets);
  }, []);
  const cover = project.artifacts?.find((item) => item.type === "image.cover");
  const replaceImage = async (imageId: string, file?: File) => {
    if (!file) return;
    setReplaceError("");
    try {
      const form = new FormData();
      form.append("file", file);
      await api(`/api/projects/${project.id}/images/${imageId}/replace`, {
        method: "POST",
        body: form
      });
      await reload();
    } catch (error) {
      setReplaceError(error instanceof Error ? error.message : "图片替换失败");
    }
  };
  return (
    <>
      <PanelTitle
        index="03"
        title="封面与配图"
        note="默认由 AI 匹配风格；也可以从预设中快速选择。封面固定 2350×1000。"
      />
      <h3 className="subhead">封面风格</h3>
      <div className="preset-strip">
        {presets?.cover.slice(0, 8).map((item) => (
          <button
            key={item.id}
            className={coverPreset === item.id ? "selected" : ""}
            onClick={() => setCoverPreset(String(item.id))}
          >
            <i style={{ background: presetColor(String(item.palette)) }} />
            <b>{item.name}</b>
            <small>{item.id}</small>
          </button>
        ))}
      </div>
      <div className="actions">
        <button
          className="primary"
          onClick={() =>
            void start(
              `/api/projects/${project.id}/cover`,
              coverPreset ? { preset_id: coverPreset } : {}
            )
          }
        >
          {cover ? "重新生成封面" : "AI 生成封面"}
        </button>
        <label className="upload-button">
          本地替换封面
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => void replaceImage("cover", event.target.files?.[0])}
          />
        </label>
      </div>
      {replaceError && (
        <div className="error-box">
          <b>{replaceError}</b>
        </div>
      )}
      <h3 className="subhead">正文配图风格</h3>
      <div className="preset-strip">
        {presets?.illustrations.slice(0, 8).map((item) => (
          <button
            key={item.id}
            className={illustrationPreset === item.id ? "selected" : ""}
            onClick={() => setIllustrationPreset(String(item.id))}
          >
            <i style={{ background: presetColor(String(item.palette ?? item.style)) }} />
            <b>{item.name}</b>
            <small>{item.type}</small>
          </button>
        ))}
      </div>
      <div className="actions">
        <button
          className="secondary"
          onClick={() =>
            void start(
              `/api/projects/${project.id}/illustrations/plan`,
              illustrationPreset ? { preset_id: illustrationPreset } : {}
            )
          }
        >
          生成配图计划
        </button>
        <button
          className="primary"
          disabled={!project.illustrations?.length}
          onClick={() => void start(`/api/projects/${project.id}/illustrations/run`)}
        >
          批量生成配图
        </button>
      </div>
      <div className="item-list">
        {project.illustrations?.map((item) => (
          <div className="list-row" key={String(item.id)}>
            {item.image_path ? (
              <img src={assetUrl(project.id, String(item.image_path))} />
            ) : (
              <span className="file-icon">{Number(item.order_index) + 1}</span>
            )}
            <div>
              <b>{String(item.anchor)}</b>
              <small>
                {String(item.type)} · {String(item.style)}
              </small>
            </div>
            <StatusPill status={String(item.status)} />
            <label className="mini-upload">
              替换
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => void replaceImage(String(item.id), event.target.files?.[0])}
              />
            </label>
          </div>
        ))}
      </div>
      <button className="text-button" onClick={() => void reload()}>
        刷新图片状态
      </button>
      <PromptArchive projectId={project.id} />
    </>
  );
}

function PromptArchive({ projectId }: { projectId: string }) {
  const [prompts, setPrompts] = useState<Array<{ path: string; content: string }>>([]);
  useEffect(() => {
    void api<{ prompts: Array<{ path: string; content: string }> }>(
      `/api/projects/${projectId}/prompts`
    ).then((result) => setPrompts(result.prompts));
  }, [projectId]);
  if (!prompts.length) return null;
  return (
    <details className="prompt-archive">
      <summary>查看 Prompt 留档（{prompts.length}）</summary>
      {prompts.map((prompt) => (
        <details key={prompt.path}>
          <summary>{prompt.path}</summary>
          <pre>{prompt.content}</pre>
        </details>
      ))}
    </details>
  );
}

function FormatStep({
  project,
  start
}: {
  project: Project;
  start: (path: string, body?: unknown) => Promise<void>;
}) {
  const [themes, setThemes] = useState<Array<{ id: string; name: string }>>([]);
  const [selected, setSelected] = useState("auto");
  useEffect(() => {
    void api<{ themes: Array<{ id: string; name: string }> }>(
      `/api/projects/${project.id}/format/themes`
    ).then((value) => setThemes(value.themes));
  }, [project.id]);
  return (
    <>
      <PanelTitle
        index="04"
        title="选择排版"
        note="AI 会推荐 1 个主主题和 2 个备选；34 个代表主题都使用真实文章按需渲染。"
      />
      <div className="theme-grid">
        <button
          className={selected === "auto" ? "selected" : ""}
          onClick={() => setSelected("auto")}
        >
          <i className="theme-swatch auto" />
          <b>AI 智能选择</b>
          <small>根据正文主题与基调决定</small>
        </button>
        {themes.map((theme, index) => (
          <button
            key={theme.id}
            className={selected === theme.id ? "selected" : ""}
            onClick={() => setSelected(theme.id)}
          >
            <i className={`theme-swatch t${index % 6}`} />
            <b>{theme.name}</b>
            <small>{theme.id}</small>
          </button>
        ))}
      </div>
      <div className="actions sticky-actions">
        <button
          className="primary"
          onClick={() => void start(`/api/projects/${project.id}/format`, { theme: selected })}
        >
          生成微信排版
        </button>
      </div>
    </>
  );
}

function PublishStep({
  project,
  start
}: {
  project: Project;
  start: (path: string, body?: unknown) => Promise<void>;
}) {
  const [title, setTitle] = useState(project.title);
  const [summary, setSummary] = useState("");
  const [author, setAuthor] = useState("");
  const [confirm, setConfirm] = useState(false);
  return (
    <>
      <PanelTitle
        index="05"
        title="推送草稿箱"
        note="正文图片会换成微信 CDN，封面作为永久素材上传，最后创建 news 草稿。"
      />
      <div className="publish-check">
        <div>
          <span className={project.steps.formatting?.status === "succeeded" ? "ok" : "wait"}>
            ✓
          </span>
          <b>文章排版</b>
          <small>
            {project.steps.formatting?.status === "succeeded" ? "已生成微信 HTML" : "请先完成排版"}
          </small>
        </div>
        <div>
          <span
            className={
              project.artifacts?.some((item) => item.type === "image.cover") ? "ok" : "wait"
            }
          >
            ✓
          </span>
          <b>封面图片</b>
          <small>
            {project.artifacts?.some((item) => item.type === "image.cover")
              ? "已准备"
              : "请先生成封面"}
          </small>
        </div>
      </div>
      <label className="field">
        推送标题
        <input value={title} maxLength={64} onChange={(event) => setTitle(event.target.value)} />
        <small>{[...title].length}/64</small>
      </label>
      <label className="field">
        摘要
        <textarea
          value={summary}
          maxLength={120}
          onChange={(event) => setSummary(event.target.value)}
          placeholder="留空则从正文第一段提取"
          rows={3}
        />
      </label>
      <label className="field">
        作者
        <input
          value={author}
          onChange={(event) => setAuthor(event.target.value)}
          placeholder="留空使用设置页默认作者"
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={confirm}
          onChange={(event) => setConfirm(event.target.checked)}
        />
        我确认本操作会真实创建公众号草稿
      </label>
      <button
        className="primary wide"
        disabled={!confirm || project.steps.formatting?.status !== "succeeded"}
        onClick={() =>
          void start(`/api/projects/${project.id}/publish`, {
            title,
            summary: summary || undefined,
            author: author || undefined
          })
        }
      >
        推送到草稿箱
      </button>
    </>
  );
}

function PreviewContent({ step, project }: { step: string; project: Project }) {
  const article = project.article?.markdown;
  if (step === "materials")
    return (
      <PreviewFrame title="素材概况">
        <div className="stats">
          <div>
            <b>{project.materials?.length ?? 0}</b>
            <span>份素材</span>
          </div>
          <div>
            <b>{project.materials?.filter((item) => item.status === "ready").length ?? 0}</b>
            <span>已提取</span>
          </div>
        </div>
        <div className="tip-card">
          <b>素材处理原则</b>
          <p>系统会保存原件和提取文本。写作只读取已经确认的素材，事实需要能够回指来源。</p>
        </div>
      </PreviewFrame>
    );
  if (step === "writing")
    return (
      <PreviewFrame title="文章预览">
        {article ? (
          <article className="markdown-preview">
            {article
              .split("\n")
              .map((line, index) =>
                line.startsWith("# ") ? (
                  <h1 key={index}>{line.slice(2)}</h1>
                ) : line.startsWith("## ") ? (
                  <h2 key={index}>{line.slice(3)}</h2>
                ) : line.trim() ? (
                  <p key={index}>{line.replace(/\*\*/g, "")}</p>
                ) : null
              )}
          </article>
        ) : (
          <EmptyPreview text="生成正文后，这里会显示移动端阅读预览。" />
        )}
      </PreviewFrame>
    );
  if (step === "images") {
    const cover = project.artifacts?.find((item) => item.type === "image.cover");
    return (
      <PreviewFrame title="图片预览">
        {cover ? (
          <img className="cover-preview" src={assetUrl(project.id, String(cover.relative_path))} />
        ) : (
          <EmptyPreview text="封面与正文配图生成后会出现在这里。" />
        )}
        <div className="image-mosaic">
          {project.illustrations
            ?.filter((item) => item.image_path)
            .map((item) => (
              <img key={String(item.id)} src={assetUrl(project.id, String(item.image_path))} />
            ))}
        </div>
      </PreviewFrame>
    );
  }
  if (step === "formatting") {
    const artifact = project.artifacts?.find((item) => item.type === "formatting.html");
    return (
      <PreviewFrame title="375px 微信预览">
        {artifact ? (
          <iframe
            title="微信排版预览"
            sandbox=""
            src={assetUrl(project.id, String(artifact.relative_path))}
          />
        ) : (
          <EmptyPreview text="选择主题并排版后，这里会显示真实文章效果。" />
        )}
      </PreviewFrame>
    );
  }
  const published = project.artifacts?.find((item) => item.type === "publishing.result");
  return (
    <PreviewFrame title="推送结果">
      {published ? (
        <div className="success-result">
          <span>✓</span>
          <h2>草稿已创建</h2>
          <p>请登录公众号后台，在“内容与互动 → 草稿箱”中预览并发表。</p>
        </div>
      ) : (
        <EmptyPreview text="完成推送后会显示草稿结果和 media_id。" />
      )}
    </PreviewFrame>
  );
}

function AdminPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [invites, setInvites] = useState<InviteCode[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [maxUses, setMaxUses] = useState(1);
  const [expiresInHours, setExpiresInHours] = useState(72);
  const [bindEmail, setBindEmail] = useState("");

  const load = useCallback(async () => {
    const [nextUsers, nextInvites] = await Promise.all([
      api<AdminUser[]>("/api/admin/users"),
      api<InviteCode[]>("/api/admin/invites")
    ]);
    setUsers(nextUsers);
    setInvites(nextInvites);
  }, []);

  useEffect(() => {
    void load().catch((cause) => setError(cause instanceof Error ? cause.message : "加载失败"));
  }, [load]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setError("");
    setNotice("");
    try {
      await action();
      await load();
      setNotice(success);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "操作失败");
    }
  };

  const updateUser = (id: string, body: Record<string, unknown>) =>
    run(() => patch(`/api/admin/users/${id}`, body), "用户信息已更新");

  return (
    <main className="page admin-page">
      <section className="page-title">
        <div>
          <p className="eyebrow">SAAS 管理</p>
          <h1>用户与邀请码</h1>
          <p>这里只管理账号和配额，不展示用户文章、产物或 API 密钥。</p>
        </div>
      </section>

      {error && <div className="error-box">{error}</div>}
      {notice && <div className="success-box">{notice}</div>}

      <section className="admin-section">
        <div className="section-heading">
          <div>
            <h2>用户账号</h2>
            <p>{users.length} 个账号</p>
          </div>
        </div>
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th>用户</th>
                <th>角色</th>
                <th>项目</th>
                <th>任务</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <tr key={user.id}>
                  <td>
                    <b>{user.displayName || user.email}</b>
                    <small>{user.email}</small>
                    <input
                      aria-label={`${user.email}显示名称`}
                      defaultValue={user.displayName}
                      placeholder="显示名称"
                      onBlur={(event) => {
                        if (event.target.value !== user.displayName)
                          void updateUser(user.id, { displayName: event.target.value });
                      }}
                    />
                  </td>
                  <td>
                    <select
                      aria-label={`${user.email}角色`}
                      value={user.role}
                      onChange={(event) => void updateUser(user.id, { role: event.target.value })}
                    >
                      <option value="user">用户</option>
                      <option value="admin">管理员</option>
                    </select>
                  </td>
                  <td>
                    <span>{user.project_count} 个</span>
                    <label>
                      上限
                      <input
                        type="number"
                        min={0}
                        value={user.project_limit}
                        onChange={(event) =>
                          setUsers((items) =>
                            items.map((item) =>
                              item.id === user.id
                                ? { ...item, project_limit: Number(event.target.value) }
                                : item
                            )
                          )
                        }
                        onBlur={(event) =>
                          void updateUser(user.id, {
                            project_limit: Number(event.target.value)
                          })
                        }
                      />
                    </label>
                  </td>
                  <td>
                    <span>{user.active_job_count} 个进行中</span>
                    <label>
                      并发上限
                      <input
                        type="number"
                        min={1}
                        value={user.job_concurrency_limit}
                        onChange={(event) =>
                          setUsers((items) =>
                            items.map((item) =>
                              item.id === user.id
                                ? {
                                    ...item,
                                    job_concurrency_limit: Number(event.target.value)
                                  }
                                : item
                            )
                          )
                        }
                        onBlur={(event) =>
                          void updateUser(user.id, {
                            job_concurrency_limit: Number(event.target.value)
                          })
                        }
                      />
                    </label>
                  </td>
                  <td>
                    <span className={user.is_disabled ? "status-disabled" : "status-active"}>
                      {user.is_disabled ? "已禁用" : "正常"}
                    </span>
                  </td>
                  <td>
                    <div className="admin-actions">
                      <button
                        className="text-button"
                        onClick={() =>
                          void run(
                            () =>
                              post(
                                `/api/admin/users/${user.id}/${user.is_disabled ? "enable" : "disable"}`
                              ),
                            user.is_disabled ? "账号已启用" : "账号已禁用"
                          )
                        }
                      >
                        {user.is_disabled ? "启用" : "禁用"}
                      </button>
                      <button
                        className="text-button"
                        onClick={() => {
                          const next = window.prompt("输入至少 10 位的新密码");
                          if (next)
                            void run(
                              () =>
                                post(`/api/admin/users/${user.id}/reset-password`, {
                                  new_password: next
                                }),
                              "密码已重置，请线下通知用户"
                            );
                        }}
                      >
                        重置密码
                      </button>
                      <button
                        className="text-button danger"
                        onClick={() => {
                          if (
                            window.confirm(
                              `删除 ${user.email}？该用户的全部项目与设置也会被永久删除。`
                            )
                          )
                            void run(
                              () => del(`/api/admin/users/${user.id}`),
                              "用户及其数据已删除"
                            );
                        }}
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="admin-section">
        <div className="section-heading">
          <div>
            <h2>邀请码</h2>
            <p>私下分发；过期、用尽或吊销后不能注册。</p>
          </div>
        </div>
        <form
          className="invite-form"
          onSubmit={(event) => {
            event.preventDefault();
            void run(
              () =>
                post("/api/admin/invites", {
                  maxUses,
                  expiresInHours,
                  ...(bindEmail.trim() ? { bindEmail: bindEmail.trim() } : {})
                }),
              "邀请码已生成"
            );
          }}
        >
          <label>
            可用次数
            <input
              type="number"
              min={1}
              value={maxUses}
              onChange={(event) => setMaxUses(Number(event.target.value))}
            />
          </label>
          <label>
            有效小时
            <input
              type="number"
              min={1}
              value={expiresInHours}
              onChange={(event) => setExpiresInHours(Number(event.target.value))}
            />
          </label>
          <label>
            绑定邮箱（可选）
            <input
              type="email"
              value={bindEmail}
              onChange={(event) => setBindEmail(event.target.value)}
              placeholder="限定某个邮箱"
            />
          </label>
          <button className="primary">生成邀请码</button>
        </form>
        <div className="invite-list">
          {invites.map((invite) => (
            <article key={invite.id}>
              <div>
                <code>{invite.code}</code>
                <span className={`invite-status ${invite.status}`}>
                  {inviteStatusText(invite.status)}
                </span>
              </div>
              <p>
                已用 {invite.used_count}/{invite.max_uses}
                {invite.bind_email ? ` · 仅限 ${invite.bind_email}` : ""}
                {invite.expires_at
                  ? ` · ${new Date(invite.expires_at).toLocaleString("zh-CN")} 过期`
                  : " · 长期有效"}
              </p>
              <div className="admin-actions">
                <button
                  className="text-button"
                  onClick={() => {
                    void navigator.clipboard.writeText(invite.code);
                    setNotice("邀请码已复制");
                  }}
                >
                  复制
                </button>
                {invite.status === "available" && (
                  <button
                    className="text-button danger"
                    onClick={() =>
                      void run(() => del(`/api/admin/invites/${invite.id}`), "邀请码已吊销")
                    }
                  >
                    吊销
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

function SettingsPage() {
  // 生图服务商预设。base_url 为完整生图端点，model 为默认模型，二者随下拉选择自动回填，
  // 用户只需填对应服务的 API Key。后端按 provider 决定 size 档位大小写，二者需保持一致。
  const IMAGE_PROVIDERS = [
    {
      id: "ark-standard",
      name: "火山方舟标准版",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
      model: "doubao-seedream-5-0-260128"
    },
    {
      id: "ark-agent-plan",
      name: "方舟 Agent Plan",
      baseUrl: "https://ark.cn-beijing.volces.com/api/plan/v3/images/generations",
      model: "doubao-seedream-5.0-lite"
    }
  ];
  const [settings, setSettings] = useState<Record<string, Record<string, unknown>> | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    llm_base_url: "https://api.deepseek.com",
    llm_model: "deepseek-v4-pro",
    llm_api_key: "",
    image_provider: "ark-standard",
    image_base_url: "https://ark.cn-beijing.volces.com/api/v3/images/generations",
    image_model: "doubao-seedream-5-0-260128",
    image_api_key: "",
    app_id: "",
    app_secret: "",
    author: "",
    target_words: "3000",
    image_concurrency: "2"
  });
  useEffect(() => {
    void api<Record<string, Record<string, unknown>>>("/api/settings").then((data) => {
      setSettings(data);
      // 用已保存的配置回填表单；密钥字段保持为空（占位符会显示掩码），保存时空值会被服务端忽略。
      const str = (ns: string, key: string, fallback: string) => {
        const value = data?.[ns]?.[key];
        return value == null ? fallback : String(value);
      };
      setForm((previous) => ({
        ...previous,
        llm_base_url: str("llm", "base_url", previous.llm_base_url),
        llm_model: str("llm", "model", previous.llm_model),
        image_provider: str("image", "provider", previous.image_provider),
        image_base_url: str("image", "base_url", previous.image_base_url),
        image_model: str("image", "model", previous.image_model),
        app_id: str("wechat", "app_id", previous.app_id),
        author: str("wechat", "author", previous.author),
        target_words: str("preferences", "target_words", previous.target_words),
        image_concurrency: str("preferences", "image_concurrency", previous.image_concurrency)
      }));
    });
  }, []);
  const update = (key: keyof typeof form, value: string) => setForm({ ...form, [key]: value });
  const selectProvider = (id: string) => {
    const preset = IMAGE_PROVIDERS.find((item) => item.id === id);
    if (!preset) return;
    setForm((previous) => ({
      ...previous,
      image_provider: id,
      image_base_url: preset.baseUrl,
      image_model: preset.model
    }));
  };
  const save = async () => {
    setError("");
    try {
      await put("/api/settings", {
        llm: { base_url: form.llm_base_url, model: form.llm_model, api_key: form.llm_api_key },
        image: {
          provider: form.image_provider,
          base_url: form.image_base_url,
          model: form.image_model,
          api_key: form.image_api_key
        },
        wechat: { app_id: form.app_id, app_secret: form.app_secret, author: form.author },
        preferences: {
          target_words: Number(form.target_words),
          image_concurrency: Number(form.image_concurrency)
        }
      });
      setSaved("设置已保存");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败");
    }
  };
  return (
    <main className="page settings-page">
      <section className="page-hero compact">
        <div>
          <p className="eyebrow">SETTINGS</p>
          <h1>一次配置，长期使用</h1>
          <p>密钥只保存在服务端，页面不会回传明文。</p>
        </div>
        <button className="primary" onClick={() => void save()}>
          保存设置
        </button>
      </section>
      {saved && <div className="success-box">{saved}</div>}
      {error && <div className="error-box">{error}</div>}
      <div className="settings-grid">
        <SettingCard
          number="01"
          title="AI 写作模型"
          note="默认使用 DeepSeek，也支持其他 OpenAI 兼容接口。"
          test={() => testSetting("llm", setSaved, setError)}
        >
          <Field
            label="Base URL"
            value={form.llm_base_url}
            onChange={(v) => update("llm_base_url", v)}
          />
          <Field label="模型" value={form.llm_model} onChange={(v) => update("llm_model", v)} />
          <Field
            label="API Key"
            type="password"
            value={form.llm_api_key}
            placeholder={maskText(settings?.llm?.api_key)}
            onChange={(v) => update("llm_api_key", v)}
          />
        </SettingCard>
        <SettingCard
          number="02"
          title="AI 生图"
          note="火山方舟 Seedream，支持标准版与 Agent Plan 两种接入。"
          test={() => testSetting("image", setSaved, setError)}
        >
          <label>
            生图服务
            <select value={form.image_provider} onChange={(e) => selectProvider(e.target.value)}>
              {IMAGE_PROVIDERS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <Field label="Base URL" value={form.image_base_url} disabled onChange={() => {}} />
          <Field label="模型" value={form.image_model} disabled onChange={() => {}} />
          <Field
            label="API Key"
            type="password"
            value={form.image_api_key}
            placeholder={maskText(settings?.image?.api_key)}
            onChange={(v) => update("image_api_key", v)}
          />
        </SettingCard>
        <SettingCard
          number="03"
          title="微信公众号"
          note="所有请求默认通过固定反向代理中转；测试只取 token，不创建草稿。"
          test={() => testSetting("wechat", setSaved, setError)}
        >
          <Field label="AppID" value={form.app_id} onChange={(v) => update("app_id", v)} />
          <Field
            label="AppSecret"
            type="password"
            value={form.app_secret}
            placeholder={maskText(settings?.wechat?.app_secret)}
            onChange={(v) => update("app_secret", v)}
          />
          <Field label="默认作者" value={form.author} onChange={(v) => update("author", v)} />
        </SettingCard>
        <SettingCard number="04" title="默认偏好" note="一键全自动会使用这些默认值。">
          <label>
            默认字数
            <select
              value={form.target_words}
              onChange={(e) => update("target_words", e.target.value)}
            >
              <option>3000</option>
              <option>5000</option>
              <option>8000</option>
            </select>
          </label>
          <label>
            生图并发
            <select
              value={form.image_concurrency}
              onChange={(e) => update("image_concurrency", e.target.value)}
            >
              <option>1</option>
              <option>2</option>
              <option>3</option>
              <option>4</option>
            </select>
          </label>
        </SettingCard>
      </div>
    </main>
  );
}

function SettingCard({
  number,
  title,
  note,
  test,
  children
}: {
  number: string;
  title: string;
  note: string;
  test?: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="setting-card">
      <div className="setting-title">
        <span>{number}</span>
        <div>
          <h2>{title}</h2>
          <p>{note}</p>
        </div>
      </div>
      <div className="setting-fields">{children}</div>
      {test && (
        <button className="text-button test-button" onClick={test}>
          测试连接 →
        </button>
      )}
    </section>
  );
}
function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder = "",
  disabled = false
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <label>
      {label}
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function watchJob(
  jobId: string,
  setJob: (event: JobEvent) => void,
  reload: () => Promise<void>,
  setError: (value: { message: string; action?: string } | null) => void
) {
  const source = new EventSource(`/api/jobs/${jobId}/events`);
  const types = [
    "job.started",
    "job.succeeded",
    "job.failed",
    "materials.analyzed",
    "writing.prompt_saved",
    "writing.titles_ready",
    "writing.plan_ready",
    "writing.section",
    "writing.quality_checked",
    "writing.article_ready",
    "images.prompt_saved",
    "images.cover_ready",
    "images.plan_ready",
    "images.illustration_progress",
    "format.punctuation",
    "format.cache_hit",
    "format.ready",
    "wechat.token_ready",
    "wechat.image_uploaded",
    "wechat.cover_uploaded",
    "wechat.published",
    "pipeline.started",
    "pipeline.stage_started",
    "pipeline.report"
  ];
  const handle = (message: MessageEvent) => {
    if (typeof message.data !== "string") return;
    const event = JSON.parse(message.data) as JobEvent;
    setJob(event);
    if (event.type === "job.failed") {
      setError({ message: String(event.payload?.error ?? "任务失败") });
      source.close();
      void reload();
    }
    if (event.type === "job.succeeded") {
      source.close();
      void reload();
    }
  };
  types.forEach((type) => source.addEventListener(type, handle as EventListener));
  source.onerror = () => {
    /* Native EventSource reconnects with Last-Event-ID. */
  };
}

function PanelTitle({ index, title, note }: { index: string; title: string; note: string }) {
  return (
    <div className="panel-title">
      <span>{index}</span>
      <div>
        <h2>{title}</h2>
        <p>{note}</p>
      </div>
    </div>
  );
}
function PreviewFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="phone-frame">
      <div className="phone-toolbar">
        <i />
        <b>{title}</b>
        <span>375 px</span>
      </div>
      <div className="phone-body">{children}</div>
    </div>
  );
}
function EmptyPreview({ text }: { text: string }) {
  return (
    <div className="empty-preview">
      <div>◌</div>
      <p>{text}</p>
    </div>
  );
}
function StatusPill({ status }: { status: string }) {
  return (
    <span className={`status-pill status-${status}`}>
      {(
        {
          draft: "创作中",
          published: "已推送",
          failed: "失败",
          ready: "已就绪",
          succeeded: "已完成",
          running: "进行中",
          planned: "已规划"
        } as Record<string, string>
      )[status] ?? status}
    </span>
  );
}
function stepName(step: string) {
  return (
    (
      {
        materials: "素材",
        writing: "创作",
        images: "配图",
        formatting: "排版",
        publishing: "推送"
      } as Record<string, string>
    )[step] ?? step
  );
}
function timeAgo(value: string) {
  const delta = Date.now() - new Date(value).getTime();
  if (delta < 60_000) return "刚刚";
  if (delta < 3_600_000) return `${Math.floor(delta / 60_000)} 分钟前`;
  if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)} 小时前`;
  return new Date(value).toLocaleDateString("zh-CN");
}
function formatBytes(bytes: number) {
  return bytes > 1024 * 1024
    ? `${(bytes / 1024 / 1024).toFixed(1)}MB`
    : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}
function presetColor(value: string) {
  return (
    (
      {
        cool: "linear-gradient(135deg,#d8ebff,#4c8ac7)",
        dark: "linear-gradient(135deg,#151a24,#5f6d80)",
        elegant: "linear-gradient(135deg,#f0e6d2,#9b7d51)",
        warm: "linear-gradient(135deg,#ffe3cc,#d66f46)",
        mono: "linear-gradient(135deg,#f8f8f5,#343434)",
        macaron: "linear-gradient(135deg,#bfe4e1,#efc5d6)",
        "mono-ink": "linear-gradient(135deg,#fff,#111)",
        blueprint: "linear-gradient(135deg,#153763,#78b4ea)"
      } as Record<string, string>
    )[value] ?? "linear-gradient(135deg,#dceee4,#8fb6a0)"
  );
}
function inviteStatusText(status: InviteCode["status"]) {
  return {
    available: "可用",
    exhausted: "已用尽",
    expired: "已过期",
    revoked: "已吊销"
  }[status];
}
function maskText(value: unknown) {
  return value && typeof value === "object" && "masked_value" in value
    ? String((value as { masked_value: string }).masked_value)
    : "未配置";
}
async function testSetting(
  kind: string,
  setSaved: (value: string) => void,
  setError: (value: string) => void
) {
  setError("");
  try {
    const result = await post<Record<string, unknown>>(`/api/settings/test/${kind}`);
    setSaved(`连接成功：${JSON.stringify(result)}`);
  } catch (cause) {
    setError(cause instanceof Error ? cause.message : "连接失败");
  }
}
