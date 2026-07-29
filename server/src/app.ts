import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import { loadConfig, type AppConfig } from "./config.js";
import { StudioDatabase } from "./db/database.js";
import { JobQueue } from "./jobs/queue.js";
import { AppError, sendError } from "./lib/errors.js";
import { projectRoot, safeResolve } from "./lib/files.js";
import { hashPassword, verifyPassword } from "./lib/security.js";
import { PipelineOrchestrator } from "./pipeline/orchestrator.js";
import { FormatterService } from "./services/formatter.js";
import { ImageService } from "./services/images.js";
import { ImageGenerationService } from "./services/imagegen.js";
import { LlmService } from "./services/llm.js";
import { CleanupService } from "./services/cleanup.js";
import { MaterialService } from "./services/materials.js";
import { ProjectService, serializeProject } from "./services/projects.js";
import { SettingsService } from "./services/settings.js";
import { WechatService } from "./services/wechat.js";
import { WriterService } from "./services/writer.js";
import { AccountService } from "./services/accounts.js";
import type { AuthenticatedUser, UserRecord } from "./types.js";

interface SessionPayload {
  sub: string;
  csrf: string;
}

const publicPaths = new Set([
  "/api/auth/setup",
  "/api/auth/register",
  "/api/auth/login",
  "/api/auth/session"
]);
const passwordSchema = z.object({ password: z.string().min(10, "密码至少 10 位").max(200) });
const emailSchema = z.string().trim().email("请输入有效邮箱").max(254);
const projectSchema = z.object({
  title: z.string().max(120).default("未命名创作"),
  mode: z.enum(["step", "auto"]).default("step")
});

export interface BuiltApp {
  app: FastifyInstance;
  db: StudioDatabase;
  config: AppConfig;
  cleanup: CleanupService;
}

export async function buildApp(overrides: Partial<AppConfig> = {}): Promise<BuiltApp> {
  const config = loadConfig(overrides);
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "body.password",
        "body.new_password",
        "body.invite_code",
        "body.api_key",
        "body.app_secret"
      ]
    },
    trustProxy: config.trustProxy,
    bodyLimit: 25 * 1024 * 1024,
    requestIdHeader: "x-request-id"
  });
  const db = new StudioDatabase(config.databasePath);
  const accounts = new AccountService(db);
  const settings = new SettingsService(db, config.settingsEncryptionKey);
  const projects = new ProjectService(db, config);
  const jobs = new JobQueue(db);
  const materials = new MaterialService(db, config);
  const llm = new LlmService(settings, config.mockMode);
  const writer = new WriterService(db, config, llm, projects);
  const imagegen = new ImageGenerationService(settings, config.mockMode);
  const images = new ImageService(db, config, imagegen, projects, settings);
  const formatter = new FormatterService(db, config, projects);
  const wechat = new WechatService(db, config, settings, projects);
  const orchestrator = new PipelineOrchestrator(
    materials,
    writer,
    images,
    formatter,
    wechat,
    projects,
    settings
  );
  // 项目自动清理：删除项目前摘掉其排队任务（同进程内有效）。
  const cleanup = new CleanupService(db, config, projects, (id) => jobs.cancelForProject(id));

  await app.register(cookie);
  await app.register(jwt, {
    secret: config.jwtSecret,
    cookie: { cookieName: "session", signed: false }
  });
  await app.register(rateLimit, { global: false, max: 20, timeWindow: "1 minute" });
  await app.register(multipart, { limits: { files: 20, fileSize: 20 * 1024 * 1024, fields: 20 } });

  app.addHook("preHandler", async (request) => {
    const protectedPath = request.url.startsWith("/api/") || request.url.startsWith("/assets/");
    if (!protectedPath || publicPaths.has(request.routeOptions.url ?? request.url)) return;
    try {
      await request.jwtVerify<SessionPayload>();
    } catch {
      throw new AppError({ code: "AUTH_REQUIRED", message: "请先登录", statusCode: 401 });
    }
    const payload = request.user as unknown as SessionPayload;
    const account = accounts.getById(payload.sub);
    if (!account)
      throw new AppError({ code: "AUTH_REQUIRED", message: "登录已失效", statusCode: 401 });
    if (account.is_disabled)
      throw new AppError({
        code: "AUTH_DISABLED",
        message: "账号已被管理员禁用",
        statusCode: 401
      });
    request.user = accounts.toAuthenticatedUser(account, payload.csrf);
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) verifyCsrf(request);
  });

  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error, request_id: request.id }, "request failed");
    if ((error as { validation?: unknown }).validation) {
      sendError(
        reply,
        new AppError({
          code: "REQUEST_INVALID",
          message: "请求参数不正确",
          details: { validation: (error as { validation: unknown }).validation },
          statusCode: 400
        })
      );
      return;
    }
    sendError(reply, error);
  });

  app.get("/healthz", async () => ({ status: "ok", version: "0.1.0", database: db.health() }));

  app.post("/api/auth/setup", async (request, reply) => {
    const { email, password } = passwordSchema
      .extend({ email: emailSchema.default("admin@localhost") })
      .parse(request.body);
    const passwordHash = await hashPassword(password);
    const user = accounts.setupAdmin(email, passwordHash);
    setSession(app, reply, config, user.id);
    return { ok: true, user: publicUser(user) };
  });

  app.post("/api/auth/register", async (request, reply) => {
    const {
      email,
      password,
      invite_code: inviteCode
    } = passwordSchema
      .extend({ email: emailSchema, invite_code: z.string().trim().min(1).max(200) })
      .parse(request.body);
    const user = accounts.register(email, await hashPassword(password), inviteCode);
    setSession(app, reply, config, user.id);
    return reply.status(201).send({ ok: true, user: publicUser(user) });
  });

  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { email, password } = passwordSchema
        .extend({ email: emailSchema.optional() })
        .parse(request.body);
      if (accounts.count() === 0)
        throw new AppError({
          code: "AUTH_SETUP_REQUIRED",
          message: "请先创建管理员账号",
          statusCode: 409
        });
      const user = email
        ? accounts.getByEmail(email)
        : ((db.raw.prepare("SELECT * FROM users ORDER BY created_at LIMIT 1").get() as
            UserRecord | undefined) ?? undefined);
      if (!user || !(await verifyPassword(password, user.password_hash)))
        throw new AppError({
          code: "AUTH_INVALID_CREDENTIALS",
          message: "邮箱或密码不正确",
          statusCode: 401
        });
      if (user.is_disabled)
        throw new AppError({
          code: "AUTH_DISABLED",
          message: "账号已被管理员禁用",
          statusCode: 401
        });
      accounts.markLogin(user.id);
      setSession(app, reply, config, user.id);
      return { ok: true, user: publicUser(user) };
    }
  );

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.clearCookie("session", { path: "/" }).clearCookie("csrf", { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/session", async (request) => {
    const setupRequired = accounts.count() === 0;
    try {
      await request.jwtVerify<SessionPayload>();
      const payload = request.user as unknown as SessionPayload;
      const user = accounts.getById(payload.sub);
      if (!user || user.is_disabled)
        return { setup_required: setupRequired, authenticated: false, user: null };
      return {
        setup_required: setupRequired,
        authenticated: true,
        user: publicUser(user)
      };
    } catch {
      return { setup_required: setupRequired, authenticated: false, user: null };
    }
  });

  app.get("/api/admin/users", async (request) => {
    requireAdmin(request);
    return accounts.listMetadata();
  });
  app.get("/api/admin/users/:id", async (request) => {
    requireAdmin(request);
    return accounts.getMetadata((request.params as { id: string }).id);
  });
  app.patch("/api/admin/users/:id", async (request) => {
    requireAdmin(request);
    const { id } = request.params as { id: string };
    const body = z
      .object({
        displayName: z.string().max(80).optional(),
        role: z.enum(["admin", "user"]).optional(),
        project_limit: z.number().int().min(0).max(10_000).optional(),
        job_concurrency_limit: z.number().int().min(1).max(100).optional()
      })
      .parse(request.body);
    accounts.update(id, {
      ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
      ...(body.role !== undefined ? { role: body.role } : {}),
      ...(body.project_limit !== undefined ? { projectLimit: body.project_limit } : {}),
      ...(body.job_concurrency_limit !== undefined
        ? { jobConcurrencyLimit: body.job_concurrency_limit }
        : {})
    });
    return accounts.getMetadata(id);
  });
  app.post("/api/admin/users/:id/disable", async (request) => {
    requireAdmin(request);
    const { id } = request.params as { id: string };
    accounts.setDisabled(id, true);
    return accounts.getMetadata(id);
  });
  app.post("/api/admin/users/:id/enable", async (request) => {
    requireAdmin(request);
    const { id } = request.params as { id: string };
    accounts.setDisabled(id, false);
    return accounts.getMetadata(id);
  });
  app.post("/api/admin/users/:id/reset-password", async (request) => {
    requireAdmin(request);
    const { id } = request.params as { id: string };
    const { new_password: newPassword } = z
      .object({ new_password: z.string().min(10, "密码至少 10 位").max(200) })
      .parse(request.body);
    accounts.resetPassword(id, await hashPassword(newPassword));
    return { ok: true };
  });
  app.delete("/api/admin/users/:id", async (request, reply) => {
    const admin = requireAdmin(request);
    const { id } = request.params as { id: string };
    accounts.assertDeleteAllowed(admin.id, id);
    const ownedProjects = db.raw
      .prepare("SELECT id FROM projects WHERE user_id=?")
      .all(id) as Array<{ id: string }>;
    for (const project of ownedProjects) {
      jobs.cancelForProject(project.id);
      await projects.remove(id, project.id);
    }
    accounts.deleteRecord(id);
    return reply.status(204).send();
  });

  app.post("/api/admin/invites", async (request, reply) => {
    const admin = requireAdmin(request);
    const body = z
      .object({
        maxUses: z.number().int().min(1).max(10_000).optional(),
        expiresInHours: z
          .number()
          .int()
          .min(1)
          .max(24 * 365)
          .optional(),
        bindEmail: emailSchema.optional()
      })
      .parse(request.body ?? {});
    return reply.status(201).send(
      accounts.createInvite(admin.id, {
        ...(body.maxUses !== undefined ? { maxUses: body.maxUses } : {}),
        ...(body.expiresInHours !== undefined ? { expiresInHours: body.expiresInHours } : {}),
        ...(body.bindEmail !== undefined ? { bindEmail: body.bindEmail } : {})
      })
    );
  });
  app.get("/api/admin/invites", async (request) => {
    requireAdmin(request);
    return accounts.listInvites();
  });
  app.delete("/api/admin/invites/:id", async (request, reply) => {
    requireAdmin(request);
    accounts.revokeInvite((request.params as { id: string }).id);
    return reply.status(204).send();
  });

  app.get("/api/settings", async (request) => settings.getPublic(currentUser(request).id));
  app.put("/api/settings", async (request) => {
    const body = z.record(z.string(), z.record(z.string(), z.unknown())).parse(request.body);
    const userId = currentUser(request).id;
    settings.update(userId, body);
    return settings.getPublic(userId);
  });
  app.post("/api/settings/test/llm", async (request) => llm.test(currentUser(request).id));
  app.post("/api/settings/test/image", async (request) => imagegen.test(currentUser(request).id));
  app.post("/api/settings/test/wechat", async (request) => wechat.test(currentUser(request).id));
  app.get("/api/settings/wechat/egress-ip", async () => ({ ip: await wechat.egressIp() }));

  app.get("/api/projects", async (request) =>
    projects.list(currentUser(request).id).map(serializeProject)
  );
  app.post("/api/projects", async (request, reply) => {
    const input = projectSchema.parse(request.body ?? {});
    return reply
      .status(201)
      .send(
        serializeProject(await projects.create(currentUser(request).id, input.title, input.mode))
      );
  });
  app.get("/api/projects/:id", async (request) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    const project = projects.get(userId, id);
    return {
      ...serializeProject(project),
      materials: materials.list(id),
      illustrations: images.list(userId, id),
      jobs: db.raw
        .prepare("SELECT * FROM jobs WHERE project_id=? ORDER BY created_at DESC LIMIT 20")
        .all(id),
      artifacts: db.raw
        .prepare(
          "SELECT id,type,relative_path,metadata_json,created_at FROM artifacts WHERE project_id=? AND superseded_at IS NULL ORDER BY created_at DESC"
        )
        .all(id),
      article: await writer.getArticle(userId, id)
    };
  });
  app.get("/api/projects/:id/prompts", async (request) => {
    const { id } = request.params as { id: string };
    projects.get(currentUser(request).id, id);
    const root = safeResolve(projectRoot(config.dataDir, id), "prompts");
    try {
      return { prompts: await collectPromptFiles(root) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { prompts: [] };
      throw error;
    }
  });
  app.patch("/api/projects/:id", async (request) => {
    const { id } = request.params as { id: string };
    return serializeProject(
      projects.update(currentUser(request).id, id, projectSchema.partial().parse(request.body))
    );
  });
  app.delete("/api/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ confirm: z.literal("DELETE") }).parse(request.body);
    void body;
    // 先摘掉该项目排队的任务，再删库 + 删目录（级联清理 materials/artifacts/illustrations/jobs 等）。
    jobs.cancelForProject(id);
    await projects.remove(currentUser(request).id, id);
    return reply.status(204).send();
  });

  app.post("/api/projects/:id/materials", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const created: Record<string, unknown>[] = [];
    if (request.isMultipart()) {
      for await (const part of request.parts()) {
        if (part.type === "file")
          created.push(
            await materials.addFile(id, {
              filename: part.filename,
              mime: part.mimetype,
              bytes: await part.toBuffer()
            })
          );
        else if (part.fieldname === "text" && String(part.value).trim())
          created.push(await materials.addText(id, String(part.value)));
      }
    } else {
      const body = z.object({ text: z.string().min(1) }).parse(request.body);
      created.push(await materials.addText(id, body.text));
    }
    projects.setStep(userId, id, "materials", "awaiting_user", "请确认提取文本并分析素材");
    return reply.status(201).send({ materials: created });
  });
  app.delete("/api/projects/:id/materials/:materialId", async (request, reply) => {
    const { id, materialId } = request.params as { id: string; materialId: string };
    projects.get(currentUser(request).id, id);
    materials.remove(id, materialId);
    return reply.status(204).send();
  });
  app.post("/api/projects/:id/materials/analyze", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const jobId = jobs.enqueue(userId, id, "materials.analyze", async ({ emit }) => {
      projects.setStep(userId, id, "materials", "running", "正在分析素材");
      const result = await materials.analyze(id);
      projects.setStep(userId, id, "materials", "succeeded", "素材分析完成");
      emit({
        step: "materials",
        type: "materials.analyzed",
        progress: 100,
        message: "素材要点已生成",
        payload: { points: (result.points as unknown[]).length }
      });
    });
    return reply.status(202).send({ job_id: jobId });
  });

  app.post("/api/projects/:id/write/titles", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const body = z
      .object({ instruction: z.string().max(2000).default("") })
      .parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(
        userId,
        id,
        "write.titles",
        writer.titlesRunner(userId, id, body.instruction)
      )
    });
  });
  app.post("/api/projects/:id/write/article", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const body = z
      .object({
        selected_id: z.string().optional(),
        target_words: z.union([z.literal(3000), z.literal(5000), z.literal(8000)]).default(3000),
        auto_select: z.boolean().default(false)
      })
      .parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(
        userId,
        id,
        "write.article",
        writer.articleRunner(userId, id, body.selected_id, body.target_words, body.auto_select)
      )
    });
  });
  app.patch("/api/projects/:id/article", async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ markdown: z.string().min(1).max(500_000) }).parse(request.body);
    return writer.saveArticle(currentUser(request).id, id, body.markdown);
  });

  app.get("/api/image-presets", async () => images.presets());
  app.post("/api/projects/:id/cover", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const body = z.object({ preset_id: z.string().optional() }).parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(
        userId,
        id,
        "cover.generate",
        images.coverRunner(userId, id, body.preset_id)
      )
    });
  });
  app.post("/api/projects/:id/illustrations/plan", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const body = z.object({ preset_id: z.string().optional() }).parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(
        userId,
        id,
        "illustrations.plan",
        images.planRunner(userId, id, body.preset_id)
      )
    });
  });
  app.patch("/api/projects/:id/illustrations/plan", async (request) => {
    const { id } = request.params as { id: string };
    projects.get(currentUser(request).id, id);
    const body = z
      .object({
        items: z.array(
          z.object({
            id: z.string(),
            anchor: z.string().min(1),
            type: z.enum([
              "infographic",
              "scene",
              "flowchart",
              "comparison",
              "framework",
              "timeline"
            ])
          })
        )
      })
      .parse(request.body);
    const update = db.raw.prepare(
      "UPDATE illustrations SET order_index=?,anchor=?,type=?,status='planned' WHERE project_id=? AND id=?"
    );
    db.raw.transaction(() =>
      body.items.forEach((item, index) => update.run(index, item.anchor, item.type, id, item.id))
    )();
    return { ok: true };
  });
  app.post("/api/projects/:id/illustrations/run", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    return reply.status(202).send({
      job_id: jobs.enqueue(
        userId,
        id,
        "illustrations.generate",
        images.illustrationsRunner(userId, id)
      )
    });
  });
  app.post("/api/projects/:id/images/:imageId/replace", async (request) => {
    const { id, imageId } = request.params as { id: string; imageId: string };
    const file = await request.file();
    if (!file)
      throw new AppError({
        code: "IMAGE_FILE_REQUIRED",
        message: "请选择替换图片",
        statusCode: 400
      });
    return images.replace(currentUser(request).id, id, imageId, await file.toBuffer());
  });

  app.get("/api/projects/:id/format/themes", async (request) =>
    formatter.themes(currentUser(request).id, (request.params as { id: string }).id)
  );
  app.post("/api/projects/:id/format", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const body = z.object({ theme: z.string().default("auto") }).parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(
        userId,
        id,
        "format.render",
        formatter.formatRunner(userId, id, body.theme)
      )
    });
  });
  app.get("/api/projects/:id/format/preview", async (request) => {
    const { id } = request.params as { id: string };
    const { theme } = z.object({ theme: z.string() }).parse(request.query);
    return formatter.preview(currentUser(request).id, id, theme);
  });
  app.post("/api/projects/:id/publish", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    const body = z
      .object({
        title: z.string().optional(),
        summary: z.string().max(120).optional(),
        author: z.string().max(32).optional(),
        need_open_comment: z.boolean().optional(),
        only_fans_can_comment: z.boolean().optional(),
        force: z.boolean().optional()
      })
      .parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(userId, id, "publish.wechat", wechat.publishRunner(userId, id, body))
    });
  });
  app.post("/api/projects/:id/run-all", async (request, reply) => {
    const { id } = request.params as { id: string };
    const userId = currentUser(request).id;
    projects.get(userId, id);
    return reply.status(202).send({
      job_id: jobs.enqueue(userId, id, "pipeline.run_all", orchestrator.runAll(userId, id))
    });
  });

  app.get("/api/jobs/:jobId", async (request) =>
    jobs.get(currentUser(request).id, (request.params as { jobId: string }).jobId)
  );
  app.get("/api/jobs/:jobId/events", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    jobs.get(currentUser(request).id, jobId);
    const after = Number(
      request.headers["last-event-id"] ?? (request.query as { after?: string }).after ?? 0
    );
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no"
    });
    const write = (event: { id?: number; type: string }) =>
      raw.write(`id: ${event.id ?? ""}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    jobs.eventHistory(jobId, after).forEach(write);
    const listener = (event: { id?: number; type: string }) => write(event);
    jobs.events.on(jobId, listener);
    const heartbeat = setInterval(() => raw.write(": heartbeat\n\n"), 20_000);
    request.raw.on("close", () => {
      clearInterval(heartbeat);
      jobs.events.off(jobId, listener);
    });
  });

  app.get("/assets/:projectId/*", async (request, reply) => {
    const { projectId, "*": assetPath } = request.params as { projectId: string; "*": string };
    projects.get(currentUser(request).id, projectId);
    const filePath = safeResolve(projectRoot(config.dataDir, projectId), assetPath);
    const extension = path.extname(filePath).toLowerCase();
    const types: Record<string, string> = {
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
      ".html": "text/html; charset=utf-8",
      ".md": "text/markdown; charset=utf-8",
      ".json": "application/json"
    };
    try {
      return reply
        .type(types[extension] ?? "application/octet-stream")
        .send(await readFile(filePath));
    } catch {
      throw new AppError({ code: "ASSET_NOT_FOUND", message: "产物文件不存在", statusCode: 404 });
    }
  });

  if (existsSync(config.webDist)) {
    await app.register(fastifyStatic, { root: config.webDist, prefix: "/", wildcard: false });
    app.get("/*", async (_request, reply) =>
      reply.type("text/html").send(await readFile(path.join(config.webDist, "index.html"), "utf8"))
    );
  }

  // 进程内定时清理随服务启动；关停时先停定时器再关库。
  cleanup.start();
  app.addHook("onClose", async () => {
    cleanup.stop();
    db.close();
  });
  return { app, db, config, cleanup };
}

function setSession(
  app: FastifyInstance,
  reply: FastifyReply,
  config: AppConfig,
  userId: string
): void {
  const csrf = crypto.randomUUID();
  const token = app.jwt.sign({ sub: userId, csrf } satisfies SessionPayload, { expiresIn: "12h" });
  const common = {
    path: "/",
    sameSite: "strict" as const,
    secure: config.secureCookies,
    maxAge: 12 * 60 * 60
  };
  reply
    .setCookie("session", token, { ...common, httpOnly: true })
    .setCookie("csrf", csrf, { ...common, httpOnly: false });
}

function verifyCsrf(request: FastifyRequest): void {
  const user = request.user as unknown as AuthenticatedUser;
  const header = request.headers["x-csrf-token"];
  if (!header || header !== request.cookies.csrf || header !== user.csrf)
    throw new AppError({
      code: "AUTH_CSRF",
      message: "安全校验失败，请刷新页面后重试",
      statusCode: 403
    });
  const origin = request.headers.origin;
  if (origin) {
    const host = request.headers["x-forwarded-host"] ?? request.headers.host;
    if (!host || new URL(origin).host !== host)
      throw new AppError({ code: "AUTH_ORIGIN", message: "请求来源不受信任", statusCode: 403 });
  }
}

function currentUser(request: FastifyRequest): AuthenticatedUser {
  return request.user as unknown as AuthenticatedUser;
}

function requireAdmin(request: FastifyRequest): AuthenticatedUser {
  const user = currentUser(request);
  if (user.role !== "admin")
    throw new AppError({
      code: "ADMIN_FORBIDDEN",
      message: "仅管理员可以执行此操作",
      statusCode: 403
    });
  return user;
}

function publicUser(user: UserRecord): Record<string, unknown> {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    displayName: user.display_name
  };
}

async function collectPromptFiles(
  root: string,
  current = root
): Promise<Array<{ path: string; content: string }>> {
  const result: Array<{ path: string; content: string }> = [];
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const absolute = path.join(current, entry.name);
    if (entry.isDirectory()) result.push(...(await collectPromptFiles(root, absolute)));
    else if (entry.isFile() && entry.name.endsWith(".md")) {
      const content = await readFile(absolute, "utf8");
      result.push({
        path: path.relative(root, absolute).replace(/\\/g, "/"),
        content: content.slice(0, 256_000)
      });
    }
    if (result.length >= 100) break;
  }
  return result.slice(0, 100);
}
