import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type BuiltApp } from "../../src/app.js";
import type { AppConfig } from "../../src/config.js";
import { m1Themes } from "../../src/services/themes.js";

const builtApps: BuiltApp[] = [];
const dirs: string[] = [];
const httpServers: Server[] = [];

afterEach(async () => {
  while (builtApps.length) await builtApps.pop()!.app.close();
  while (httpServers.length)
    await new Promise<void>((resolve, reject) =>
      httpServers.pop()!.close((error) => (error ? reject(error) : resolve()))
    );
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

async function freshApp(overrides: Partial<AppConfig> = {}): Promise<BuiltApp> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "wechat-studio-app-"));
  dirs.push(dataDir);
  const built = await buildApp({
    dataDir,
    databasePath: path.join(dataDir, "studio.sqlite"),
    jwtSecret: "test-jwt-secret-at-least-thirty-two-chars",
    settingsEncryptionKey: "test-encryption-key-at-least-thirty-two",
    mockMode: true,
    secureCookies: false,
    trustProxy: false,
    ...overrides
  });
  builtApps.push(built);
  return built;
}

async function setupSession(built: BuiltApp): Promise<{ cookie: string; csrf: string }> {
  const response = await built.app.inject({
    method: "POST",
    url: "/api/auth/setup",
    payload: { password: "a-long-test-password" }
  });
  expect(response.statusCode).toBe(200);
  const setCookies = response.headers["set-cookie"] as unknown as string[];
  const values = (Array.isArray(setCookies) ? setCookies : [String(setCookies)]).map(
    (entry) => entry.split(";", 1)[0]!
  );
  const cookie = values.join("; ");
  const csrf = /(?:^|; )csrf=([^;]+)/.exec(cookie)?.[1];
  expect(csrf).toBeTruthy();
  return { cookie, csrf: decodeURIComponent(csrf!) };
}

const mutateHeaders = (session: { cookie: string; csrf: string }) => ({
  cookie: session.cookie,
  "x-csrf-token": session.csrf
});

async function waitJob(built: BuiltApp, jobId: string): Promise<Record<string, unknown>> {
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const job = built.db.raw.prepare("SELECT * FROM jobs WHERE id=?").get(jobId) as Record<
      string,
      unknown
    >;
    if (["succeeded", "failed", "failed_recoverable"].includes(String(job.status))) return job;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("job timeout");
}

describe("authenticated M1 API", () => {
  it("protects business APIs, blocks setup replay, and masks settings", async () => {
    const built = await freshApp();
    expect((await built.app.inject({ method: "GET", url: "/api/projects" })).statusCode).toBe(401);
    const session = await setupSession(built);
    expect(
      (
        await built.app.inject({
          method: "POST",
          url: "/api/auth/setup",
          payload: { password: "another-long-password" }
        })
      ).statusCode
    ).toBe(409);
    expect(
      (
        await built.app.inject({
          method: "PUT",
          url: "/api/settings",
          headers: { cookie: session.cookie },
          payload: { llm: { api_key: "sk-secret-value" } }
        })
      ).statusCode
    ).toBe(403);
    const saved = await built.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: mutateHeaders(session),
      payload: { llm: { api_key: "sk-secret-value", model: "deepseek-chat" } }
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain("sk-secret-value");
    expect(saved.json().llm.api_key).toMatchObject({ configured: true });
  });

  it("runs the complete mock pipeline and persists all core artifacts", async () => {
    const built = await freshApp();
    const session = await setupSession(built);
    const projectResponse = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: mutateHeaders(session),
      payload: { title: "端到端验收", mode: "step" }
    });
    expect(projectResponse.statusCode).toBe(201);
    const projectId = projectResponse.json().id as string;
    const material = await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/materials`,
      headers: mutateHeaders(session),
      payload: {
        text: "公众号创作常常不是卡在写字，而是卡在素材分散、图片返工和排版发布。把流程拆成可恢复的步骤，可以让每一步都有明确产物。数据要求：封面必须是2350×1000像素，正文配图保持统一风格。"
      }
    });
    expect(material.statusCode).toBe(201);
    const run = await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/run-all`,
      headers: mutateHeaders(session),
      payload: {}
    });
    expect(run.statusCode).toBe(202);
    const job = await waitJob(built, run.json().job_id as string);
    expect(job.status, String(job.error ?? "")).toBe("succeeded");
    const project = built.db.raw
      .prepare("SELECT * FROM projects WHERE id=?")
      .get(projectId) as Record<string, unknown>;
    expect(project.overall_status).toBe("published");
    const artifacts = built.db.raw
      .prepare(
        "SELECT type,relative_path FROM artifacts WHERE project_id=? AND superseded_at IS NULL"
      )
      .all(projectId) as Array<{ type: string; relative_path: string }>;
    expect(artifacts.map((item) => item.type)).toEqual(
      expect.arrayContaining([
        "writing.titles",
        "writing.article",
        "image.cover",
        "formatting.html",
        "publishing.result"
      ])
    );
    for (const relative of [
      "analysis/material-summary.json",
      "writing/article.final.md",
      "images/illustration-plan.json",
      "formatting/wechat-fragment.html",
      "publishing/request.redacted.json"
    ]) {
      expect(() =>
        requireFs().accessSync(path.join(built.config.dataDir, "projects", projectId, relative))
      ).not.toThrow();
    }
    const articleText = requireFs().readFileSync(
      path.join(built.config.dataDir, "projects", projectId, "writing", "article.final.md"),
      "utf8"
    );
    // 一键流水线默认目标为 3000 字；mock 终检允许约 15% 浮动。
    expect((articleText.match(/[\u4e00-\u9fff]/g) ?? []).length).toBeGreaterThanOrEqual(2_500);
    const prompts = await built.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}/prompts`,
      headers: { cookie: session.cookie }
    });
    expect(prompts.statusCode).toBe(200);
    expect(prompts.json().prompts.length).toBeGreaterThanOrEqual(8);
    expect(prompts.body).toContain("rules_version");
    const cover = artifacts.find((item) => item.type === "image.cover");
    expect(cover).toBeTruthy();
    const events = built.db.raw
      .prepare("SELECT COUNT(*) AS count FROM job_events WHERE job_id=?")
      .get(run.json().job_id) as { count: number };
    expect(events.count).toBeGreaterThan(15);
  }, 60_000);

  it("exposes generated titles even before the article body exists", async () => {
    // 回归：titlesRunner 只写 titles.json、不写 article.final.md。
    // getArticle 必须把两者分开读，否则读不到正文会连带把已生成的标题吞成 null，
    // 前端表现为「生成 3 个标题后标题不出现」。
    const built = await freshApp();
    const session = await setupSession(built);
    const projectResponse = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: mutateHeaders(session),
      payload: { title: "仅生成标题", mode: "step" }
    });
    const projectId = projectResponse.json().id as string;
    await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/materials`,
      headers: mutateHeaders(session),
      payload: { text: "用于生成标题的素材文本，需要先分析再生成标题。" }
    });
    const analyze = await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/materials/analyze`,
      headers: mutateHeaders(session),
      payload: {}
    });
    expect(analyze.statusCode).toBe(202);
    await waitJob(built, analyze.json().job_id as string);
    const titlesRun = await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/write/titles`,
      headers: mutateHeaders(session),
      payload: { instruction: "" }
    });
    expect(titlesRun.statusCode).toBe(202);
    await waitJob(built, titlesRun.json().job_id as string);

    const root = path.join(built.config.dataDir, "projects", projectId);
    expect(() => requireFs().accessSync(path.join(root, "writing", "titles.json"))).not.toThrow();
    expect(() => requireFs().accessSync(path.join(root, "writing", "article.final.md"))).toThrow();

    const project = await built.app.inject({
      method: "GET",
      url: `/api/projects/${projectId}`,
      headers: { cookie: session.cookie }
    });
    expect(project.statusCode).toBe(200);
    const article = project.json().article as {
      markdown: string;
      titles: { titles: unknown[] } | null;
    };
    expect(article.markdown).toBe("");
    expect(article.titles).not.toBeNull();
    expect(article.titles!.titles).toHaveLength(3);
  });

  it("renders every M1 theme and keeps structured callouts safe", async () => {
    const built = await freshApp();
    const session = await setupSession(built);
    const projectResponse = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: mutateHeaders(session),
      payload: { title: "主题烟测", mode: "step" }
    });
    const projectId = projectResponse.json().id as string;
    const root = path.join(built.config.dataDir, "projects", projectId);
    mkdirSync(path.join(root, "writing"), { recursive: true });
    writeFileSync(
      path.join(root, "writing", "article.final.md"),
      `# 主题烟测

:::intro
这是导语结构，用于验证主题渲染不会丢失文章语义。
:::

## 核心方法

> [!important] 关键结论
> 流程应当可恢复、可追踪，并且由用户确认后发布。

> [!tip] 实践建议
> 先完成模拟验收，再按需执行真实接口测试。

>> 这是一个需要保留层级关系的案例引用。

:::end
这是结语结构。
:::
`,
      "utf8"
    );

    for (const theme of m1Themes) {
      const response = await built.app.inject({
        method: "GET",
        url: `/api/projects/${projectId}/format/preview?theme=${encodeURIComponent(theme)}`,
        headers: { cookie: session.cookie }
      });
      expect(response.statusCode, `${theme}: ${response.body}`).toBe(200);
      const html = response.json().html as string;
      expect(html.length).toBeGreaterThan(100);
      expect(html).not.toMatch(/<script\b/i);
      expect(html).not.toMatch(/on\w+\s*=/i);
    }
  }, 180_000);

  it("honors the WeChat proxy contract with token caching and endpoint order", async () => {
    const calls: string[] = [];
    let draftPayload: Record<string, unknown> | undefined;
    const mock = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      calls.push(url.pathname);
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        response.setHeader("content-type", "application/json");
        if (url.pathname === "/cgi-bin/token")
          response.end(JSON.stringify({ access_token: "contract-token", expires_in: 7200 }));
        else if (url.pathname === "/cgi-bin/media/uploadimg")
          response.end(JSON.stringify({ url: "https://mmbiz.qpic.cn/contract/body.jpg" }));
        else if (url.pathname === "/cgi-bin/material/add_material")
          response.end(JSON.stringify({ media_id: "contract-cover-media" }));
        else if (url.pathname === "/cgi-bin/draft/add") {
          draftPayload = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<
            string,
            unknown
          >;
          response.end(JSON.stringify({ media_id: "contract-draft-media" }));
        } else {
          response.statusCode = 404;
          response.end(JSON.stringify({ errcode: 404, errmsg: "not found" }));
        }
      });
    });
    httpServers.push(mock);
    await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
    const address = mock.address();
    if (!address || typeof address === "string") throw new Error("mock server did not bind");

    const built = await freshApp({
      mockMode: false,
      wechatApiBaseUrl: `http://127.0.0.1:${address.port}`
    });
    const session = await setupSession(built);
    await built.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: mutateHeaders(session),
      payload: {
        wechat: { app_id: "wx-contract", app_secret: "secret-contract", author: "测试作者" }
      }
    });
    const projectResponse = await built.app.inject({
      method: "POST",
      url: "/api/projects",
      headers: mutateHeaders(session),
      payload: { title: "微信契约测试", mode: "step" }
    });
    const projectId = projectResponse.json().id as string;
    const root = path.join(built.config.dataDir, "projects", projectId);
    mkdirSync(path.join(root, "writing"), { recursive: true });
    mkdirSync(path.join(root, "formatting", "images"), { recursive: true });
    mkdirSync(path.join(root, "images"), { recursive: true });
    writeFileSync(
      path.join(root, "writing", "article.final.md"),
      "# 微信契约测试\n\n这是摘要正文。",
      "utf8"
    );
    writeFileSync(
      path.join(root, "formatting", "wechat-fragment.html"),
      '<section><p>正文</p><img src="images/body.webp"></section>',
      "utf8"
    );
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3355aa" } })
      .webp()
      .toFile(path.join(root, "formatting", "images", "body.webp"));
    await sharp({ create: { width: 1350, height: 1000, channels: 3, background: "#f5a623" } })
      .png()
      .toFile(path.join(root, "images", "cover.png"));
    built.db.raw
      .prepare(
        "INSERT INTO artifacts(id,project_id,type,relative_path,sha256,metadata_json,created_at) VALUES(?,?,?,?,?,?,?)"
      )
      .run(
        randomUUID(),
        projectId,
        "image.cover",
        "images/cover.png",
        "0".repeat(64),
        "{}",
        new Date().toISOString()
      );

    const publish = await built.app.inject({
      method: "POST",
      url: `/api/projects/${projectId}/publish`,
      headers: mutateHeaders(session),
      payload: {}
    });
    expect(publish.statusCode).toBe(202);
    const job = await waitJob(built, publish.json().job_id as string);
    expect(job.status, String(job.error ?? "")).toBe("succeeded");
    expect(calls).toEqual([
      "/cgi-bin/token",
      "/cgi-bin/media/uploadimg",
      "/cgi-bin/material/add_material",
      "/cgi-bin/draft/add"
    ]);
    expect(calls.filter((item) => item === "/cgi-bin/token")).toHaveLength(1);
    const article = (draftPayload?.articles as Array<Record<string, unknown>>)[0]!;
    expect(article.article_type).toBe("news");
    expect(article.content).toContain("https://mmbiz.qpic.cn/contract/body.jpg");
    expect(article.thumb_media_id).toBe("contract-cover-media");
  }, 60_000);
});

function requireFs(): typeof import("node:fs") {
  return process.getBuiltinModule("node:fs");
}
