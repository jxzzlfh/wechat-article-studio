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
import { MaterialService } from "./services/materials.js";
import { ProjectService, serializeProject } from "./services/projects.js";
import { SettingsService } from "./services/settings.js";
import { WechatService } from "./services/wechat.js";
import { WriterService } from "./services/writer.js";

interface SessionPayload {
  sub: string;
  csrf: string;
}

const publicPaths = new Set(["/api/auth/setup", "/api/auth/login", "/api/auth/session"]);
const passwordSchema = z.object({ password: z.string().min(10, "密码至少 10 位").max(200) });
const projectSchema = z.object({
  title: z.string().max(120).default("未命名创作"),
  mode: z.enum(["step", "auto"]).default("step")
});

export interface BuiltApp {
  app: FastifyInstance;
  db: StudioDatabase;
  config: AppConfig;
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
        "body.api_key",
        "body.app_secret"
      ]
    },
    trustProxy: config.trustProxy,
    bodyLimit: 25 * 1024 * 1024,
    requestIdHeader: "x-request-id"
  });
  const db = new StudioDatabase(config.databasePath);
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

  await app.register(cookie);
  await app.register(jwt, {
    secret: config.jwtSecret,
    cookie: { cookieName: "session", signed: false }
  });
  await app.register(rateLimit, { global: false, max: 20, timeWindow: "1 minute" });
  await app.register(multipart, { limits: { files: 20, fileSize: 20 * 1024 * 1024, fields: 20 } });

  app.addHook("preHandler", async (request) => {
    if (
      !request.url.startsWith("/api/") ||
      publicPaths.has(request.routeOptions.url ?? request.url)
    )
      return;
    try {
      await request.jwtVerify<SessionPayload>();
    } catch {
      throw new AppError({ code: "AUTH_REQUIRED", message: "请先登录", statusCode: 401 });
    }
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
    const state = db.raw.prepare("SELECT setup_completed_at FROM app_state WHERE id=1").get() as {
      setup_completed_at: string | null;
    };
    if (state.setup_completed_at)
      throw new AppError({
        code: "AUTH_SETUP_COMPLETE",
        message: "访问密码已经设置，不能再次覆盖",
        statusCode: 409
      });
    const { password } = passwordSchema.parse(request.body);
    const passwordHash = await hashPassword(password);
    const timestamp = new Date().toISOString();
    db.raw.transaction(() => {
      db.raw
        .prepare("INSERT INTO auth(id,password_hash,created_at,updated_at) VALUES(1,?,?,?)")
        .run(passwordHash, timestamp, timestamp);
      db.raw.prepare("UPDATE app_state SET setup_completed_at=? WHERE id=1").run(timestamp);
    })();
    setSession(app, reply, config);
    return { ok: true };
  });

  app.post(
    "/api/auth/login",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const { password } = passwordSchema.parse(request.body);
      const row = db.raw.prepare("SELECT password_hash FROM auth WHERE id=1").get() as
        { password_hash: string } | undefined;
      if (!row)
        throw new AppError({
          code: "AUTH_SETUP_REQUIRED",
          message: "请先设置访问密码",
          statusCode: 409
        });
      if (!(await verifyPassword(password, row.password_hash)))
        throw new AppError({
          code: "AUTH_INVALID_PASSWORD",
          message: "密码不正确",
          statusCode: 401
        });
      setSession(app, reply, config);
      return { ok: true };
    }
  );

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.clearCookie("session", { path: "/" }).clearCookie("csrf", { path: "/" });
    return { ok: true };
  });

  app.get("/api/auth/session", async (request) => {
    const state = db.raw.prepare("SELECT setup_completed_at FROM app_state WHERE id=1").get() as {
      setup_completed_at: string | null;
    };
    try {
      await request.jwtVerify<SessionPayload>();
      return { setup_required: !state.setup_completed_at, authenticated: true };
    } catch {
      return { setup_required: !state.setup_completed_at, authenticated: false };
    }
  });

  app.get("/api/settings", async () => settings.getPublic());
  app.put("/api/settings", async (request) => {
    const body = z.record(z.string(), z.record(z.string(), z.unknown())).parse(request.body);
    settings.update(body);
    return settings.getPublic();
  });
  app.post("/api/settings/test/llm", async () => llm.test());
  app.post("/api/settings/test/image", async () => imagegen.test());
  app.post("/api/settings/test/wechat", async () => wechat.test());
  app.get("/api/settings/wechat/egress-ip", async () => ({ ip: await wechat.egressIp() }));

  app.get("/api/projects", async () => projects.list().map(serializeProject));
  app.post("/api/projects", async (request, reply) => {
    const input = projectSchema.parse(request.body ?? {});
    return reply.status(201).send(serializeProject(await projects.create(input.title, input.mode)));
  });
  app.get("/api/projects/:id", async (request) => {
    const { id } = request.params as { id: string };
    const project = projects.get(id);
    return {
      ...serializeProject(project),
      materials: materials.list(id),
      illustrations: images.list(id),
      jobs: db.raw
        .prepare("SELECT * FROM jobs WHERE project_id=? ORDER BY created_at DESC LIMIT 20")
        .all(id),
      artifacts: db.raw
        .prepare(
          "SELECT id,type,relative_path,metadata_json,created_at FROM artifacts WHERE project_id=? AND superseded_at IS NULL ORDER BY created_at DESC"
        )
        .all(id),
      article: await writer.getArticle(id)
    };
  });
  app.get("/api/projects/:id/prompts", async (request) => {
    const { id } = request.params as { id: string };
    projects.get(id);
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
    return serializeProject(projects.update(id, projectSchema.partial().parse(request.body)));
  });
  app.delete("/api/projects/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ confirm: z.literal("DELETE") }).parse(request.body);
    void body;
    // 先摘掉该项目排队的任务，再删库 + 删目录（级联清理 materials/artifacts/illustrations/jobs 等）。
    jobs.cancelForProject(id);
    await projects.remove(id);
    return reply.status(204).send();
  });

  app.post("/api/projects/:id/materials", async (request, reply) => {
    const { id } = request.params as { id: string };
    projects.get(id);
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
    projects.setStep(id, "materials", "awaiting_user", "请确认提取文本并分析素材");
    return reply.status(201).send({ materials: created });
  });
  app.delete("/api/projects/:id/materials/:materialId", async (request, reply) => {
    const { id, materialId } = request.params as { id: string; materialId: string };
    materials.remove(id, materialId);
    return reply.status(204).send();
  });
  app.post("/api/projects/:id/materials/analyze", async (request, reply) => {
    const { id } = request.params as { id: string };
    const jobId = jobs.enqueue(id, "materials.analyze", async ({ emit }) => {
      projects.setStep(id, "materials", "running", "正在分析素材");
      const result = await materials.analyze(id);
      projects.setStep(id, "materials", "succeeded", "素材分析完成");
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
    const body = z
      .object({ instruction: z.string().max(2000).default("") })
      .parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(id, "write.titles", writer.titlesRunner(id, body.instruction))
    });
  });
  app.post("/api/projects/:id/write/article", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z
      .object({
        selected_id: z.string().optional(),
        target_words: z.union([z.literal(3000), z.literal(5000), z.literal(8000)]).default(5000),
        auto_select: z.boolean().default(false)
      })
      .parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(
        id,
        "write.article",
        writer.articleRunner(id, body.selected_id, body.target_words, body.auto_select)
      )
    });
  });
  app.patch("/api/projects/:id/article", async (request) => {
    const { id } = request.params as { id: string };
    const body = z.object({ markdown: z.string().min(1).max(500_000) }).parse(request.body);
    return writer.saveArticle(id, body.markdown);
  });

  app.get("/api/image-presets", async () => images.presets());
  app.post("/api/projects/:id/cover", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ preset_id: z.string().optional() }).parse(request.body ?? {});
    return reply
      .status(202)
      .send({ job_id: jobs.enqueue(id, "cover.generate", images.coverRunner(id, body.preset_id)) });
  });
  app.post("/api/projects/:id/illustrations/plan", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ preset_id: z.string().optional() }).parse(request.body ?? {});
    return reply.status(202).send({
      job_id: jobs.enqueue(id, "illustrations.plan", images.planRunner(id, body.preset_id))
    });
  });
  app.patch("/api/projects/:id/illustrations/plan", async (request) => {
    const { id } = request.params as { id: string };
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
    return reply
      .status(202)
      .send({ job_id: jobs.enqueue(id, "illustrations.generate", images.illustrationsRunner(id)) });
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
    return images.replace(id, imageId, await file.toBuffer());
  });

  app.get("/api/projects/:id/format/themes", async (request) =>
    formatter.themes((request.params as { id: string }).id)
  );
  app.post("/api/projects/:id/format", async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ theme: z.string().default("auto") }).parse(request.body ?? {});
    return reply
      .status(202)
      .send({ job_id: jobs.enqueue(id, "format.render", formatter.formatRunner(id, body.theme)) });
  });
  app.get("/api/projects/:id/format/preview", async (request) => {
    const { id } = request.params as { id: string };
    const { theme } = z.object({ theme: z.string() }).parse(request.query);
    return formatter.preview(id, theme);
  });
  app.post("/api/projects/:id/publish", async (request, reply) => {
    const { id } = request.params as { id: string };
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
    return reply
      .status(202)
      .send({ job_id: jobs.enqueue(id, "publish.wechat", wechat.publishRunner(id, body)) });
  });
  app.post("/api/projects/:id/run-all", async (request, reply) => {
    const { id } = request.params as { id: string };
    return reply
      .status(202)
      .send({ job_id: jobs.enqueue(id, "pipeline.run_all", orchestrator.runAll(id)) });
  });

  app.get("/api/jobs/:jobId", async (request) =>
    jobs.get((request.params as { jobId: string }).jobId)
  );
  app.get("/api/jobs/:jobId/events", async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    jobs.get(jobId);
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
    projects.get(projectId);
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

  app.addHook("onClose", async () => db.close());
  return { app, db, config };
}

function setSession(app: FastifyInstance, reply: FastifyReply, config: AppConfig): void {
  const csrf = crypto.randomUUID();
  const token = app.jwt.sign({ sub: "owner", csrf } satisfies SessionPayload, { expiresIn: "12h" });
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
  const user = request.user as SessionPayload;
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
