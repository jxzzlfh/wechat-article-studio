import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import sharp from "sharp";
import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import type { JobRunner } from "../jobs/queue.js";
import { AppError } from "../lib/errors.js";
import { ensureProjectLayout, readUtf8, safeResolve, sha256, writeUtf8 } from "../lib/files.js";
import { ArtifactService } from "./artifacts.js";
import type { ProjectService } from "./projects.js";
import type { SettingsService } from "./settings.js";

interface TokenCache {
  value: string;
  expiresAt: number;
}

interface PublishInput {
  title?: string | undefined;
  summary?: string | undefined;
  author?: string | undefined;
  need_open_comment?: boolean | undefined;
  only_fans_can_comment?: boolean | undefined;
  force?: boolean | undefined;
}

export class WechatService {
  private readonly tokenByUser = new Map<string, TokenCache>();
  private readonly tokenPromiseByUser = new Map<string, Promise<string>>();
  private readonly artifacts: ArtifactService;

  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly projects: ProjectService
  ) {
    this.artifacts = new ArtifactService(db);
  }

  publishRunner(userId: string, projectId: string, input: PublishInput): JobRunner {
    return async ({ emit }) => {
      this.projects.get(userId, projectId);
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      let html: string;
      let markdown: string;
      try {
        [html, markdown] = await Promise.all([
          readUtf8(safeResolve(root, "formatting/wechat-fragment.html")),
          readUtf8(safeResolve(root, "writing/article.final.md"))
        ]);
      } catch {
        throw new AppError({
          code: "WECHAT_FORMAT_REQUIRED",
          message: "请先完成文章排版",
          statusCode: 400
        });
      }
      const title =
        input.title?.trim() || markdown.match(/^#\s+(.+)$/m)?.[1]?.trim() || "公众号文章";
      const summary = (input.summary?.trim() || firstParagraph(markdown)).slice(0, 120);
      const author = input.author?.trim() || this.settings.get(userId, "wechat", "author", "");
      if ([...title].length > 64)
        throw new AppError({
          code: "WECHAT_TITLE_TOO_LONG",
          message: "标题不能超过 64 个字符",
          action: "请缩短推送标题后重试。",
          statusCode: 400
        });
      const cover = this.artifacts.latest(projectId, "image.cover");
      if (!cover)
        throw new AppError({
          code: "WECHAT_COVER_REQUIRED",
          message: "推送前需要一张封面图",
          statusCode: 400
        });
      const contentHash = sha256(
        JSON.stringify({ title, summary, author, html, cover: cover.sha256 })
      );
      const duplicate = this.db.raw
        .prepare(
          "SELECT media_id,created_at FROM publish_attempts WHERE project_id=? AND content_hash=? AND status='succeeded' ORDER BY created_at DESC LIMIT 1"
        )
        .get(projectId, contentHash) as { media_id: string; created_at: string } | undefined;
      if (duplicate && !input.force)
        throw new AppError({
          code: "WECHAT_DUPLICATE",
          message: "相同版本已经推送过，为避免重复草稿已停止",
          action: "如确实需要再次推送，请勾选“强制再次推送”。",
          details: duplicate,
          statusCode: 409
        });

      this.projects.setStep(
        userId,
        projectId,
        "publishing",
        "running",
        "正在上传微信素材并创建草稿"
      );
      const token = await this.getAccessToken(userId);
      emit({
        step: "publishing",
        type: "wechat.token_ready",
        progress: 10,
        message: "微信凭证已就绪"
      });
      const rewritten = await this.uploadBodyImages(html, root, token, (current, total) => {
        emit({
          step: "publishing",
          type: "wechat.image_uploaded",
          progress: 10 + Math.round((current / Math.max(1, total)) * 45),
          message: `正文图片 ${current}/${total} 已换为微信链接`
        });
      });
      const coverPath = safeResolve(root, cover.relative_path);
      const thumbMediaId = await this.uploadPermanentImage(
        await readFile(coverPath),
        path.basename(coverPath),
        token
      );
      emit({
        step: "publishing",
        type: "wechat.cover_uploaded",
        progress: 70,
        message: "封面素材已上传"
      });
      const body = {
        articles: [
          {
            article_type: "news",
            title,
            author,
            digest: summary,
            content: rewritten,
            thumb_media_id: thumbMediaId,
            need_open_comment: input.need_open_comment === false ? 0 : 1,
            only_fans_can_comment: input.only_fans_can_comment ? 1 : 0
          }
        ]
      };
      const redactedPath = "publishing/request.redacted.json";
      await writeUtf8(
        safeResolve(root, redactedPath),
        JSON.stringify(
          {
            ...body,
            articles: body.articles.map((article) => ({
              ...article,
              content: `[HTML ${rewritten.length} chars]`,
              thumb_media_id: "[REDACTED]"
            }))
          },
          null,
          2
        )
      );
      const result = this.config.mockMode
        ? { media_id: `mock-draft-${contentHash.slice(0, 16)}` }
        : await this.requestJson<{ media_id?: string }>(
            `/cgi-bin/draft/add?access_token=${encodeURIComponent(token)}`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body)
            }
          );
      if (!result.media_id) throw this.wechatError(result, "创建草稿失败");
      const attemptId = randomUUID();
      this.db.raw
        .prepare(
          "INSERT INTO publish_attempts(id,project_id,content_hash,status,media_id,created_at) VALUES(?,?,?,?,?,?)"
        )
        .run(
          attemptId,
          projectId,
          contentHash,
          "succeeded",
          result.media_id,
          new Date().toISOString()
        );
      this.artifacts.record(
        projectId,
        "publishing.result",
        redactedPath,
        JSON.stringify({ media_id: result.media_id }),
        { media_id: result.media_id, published_at: new Date().toISOString() }
      );
      this.projects.setStep(userId, projectId, "publishing", "succeeded", "草稿已创建");
      emit({
        step: "publishing",
        type: "wechat.published",
        progress: 100,
        message: "已推送到公众号草稿箱",
        payload: { media_id: result.media_id }
      });
    };
  }

  async test(userId: string): Promise<Record<string, unknown>> {
    const token = await this.getAccessToken(userId, true);
    return {
      ok: Boolean(token),
      api_base_url: this.config.wechatApiBaseUrl,
      egress_ip: await this.egressIp()
    };
  }

  async egressIp(): Promise<string> {
    if (this.config.mockMode) return "127.0.0.1";
    try {
      const response = await fetch("https://api.ipify.org?format=json", {
        signal: AbortSignal.timeout(8_000)
      });
      const result = (await response.json()) as { ip?: string };
      return result.ip ?? "无法识别";
    } catch {
      return "无法识别";
    }
  }

  private async getAccessToken(userId: string, force = false): Promise<string> {
    if (this.config.mockMode) return "mock-access-token";
    const cached = this.tokenByUser.get(userId);
    if (!force && cached && cached.expiresAt > Date.now() + 300_000) return cached.value;
    const pending = this.tokenPromiseByUser.get(userId);
    if (pending) return pending;
    const tokenPromise = (async () => {
      const appId = this.settings.get(userId, "wechat", "app_id", "");
      const appSecret = this.settings.get(userId, "wechat", "app_secret", "");
      if (!appId || !appSecret)
        throw new AppError({
          code: "WECHAT_NOT_CONFIGURED",
          message: "尚未配置公众号 AppID 和 AppSecret",
          action: "请到设置页完成微信公众号配置。",
          statusCode: 400
        });
      const result = await this.requestJson<{ access_token?: string; expires_in?: number }>(
        `/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(appSecret)}`
      );
      if (!result.access_token) throw this.wechatError(result, "获取微信 access_token 失败");
      this.tokenByUser.set(userId, {
        value: result.access_token,
        expiresAt: Date.now() + Math.max(300, result.expires_in ?? 7200) * 1000
      });
      return result.access_token;
    })();
    this.tokenPromiseByUser.set(userId, tokenPromise);
    try {
      return await tokenPromise;
    } finally {
      this.tokenPromiseByUser.delete(userId);
    }
  }

  private async uploadBodyImages(
    html: string,
    root: string,
    token: string,
    progress: (current: number, total: number) => void
  ): Promise<string> {
    const sources = [
      ...new Set(
        [...html.matchAll(/<img\b[^>]*\bsrc=["']([^"']+)["']/gi)].map((match) => match[1]!)
      )
    ];
    const pending = sources.filter(
      (source) =>
        !/^(?:https?:)?\/\/(?:mmbiz\.qpic\.cn|mmbiz\.qlogo\.cn|mmbiz\.qpic\.cn)/i.test(source)
    );
    let rewritten = html;
    let current = 0;
    for (const source of pending) {
      const bytes = await this.readImageSource(source, root);
      const metadata = await sharp(bytes).metadata();
      let upload = bytes;
      let filename =
        path.basename(new URL(source, "https://local.invalid/").pathname) || "image.png";
      if (metadata.format === "webp") {
        upload = await sharp(bytes).jpeg({ quality: 92 }).toBuffer();
        filename = filename.replace(/\.webp$/i, ".jpg");
      }
      const url = await this.uploadBodyImage(upload, filename, token);
      rewritten = rewritten.split(source).join(url);
      progress(++current, pending.length);
    }
    return rewritten;
  }

  private async readImageSource(source: string, root: string): Promise<Uint8Array> {
    if (/^https?:\/\//i.test(source)) return this.downloadPublicImage(source);
    if (/^(?:data:|file:|\\\\|\/)/i.test(source))
      throw new AppError({
        code: "WECHAT_IMAGE_SOURCE_BLOCKED",
        message: "正文包含不允许的图片地址",
        details: { source },
        statusCode: 400
      });
    return readFile(safeResolve(root, "formatting", source));
  }

  private async downloadPublicImage(source: string): Promise<Uint8Array> {
    const url = new URL(source);
    if (url.protocol !== "https:")
      throw new AppError({
        code: "WECHAT_REMOTE_IMAGE_PROTOCOL",
        message: "远程正文图片必须使用 HTTPS",
        statusCode: 400
      });
    await assertPublicHostname(url.hostname);
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (!response.ok)
      throw new AppError({
        code: "WECHAT_REMOTE_IMAGE_FAILED",
        message: "无法下载正文远程图片",
        retryable: true
      });
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > 10 * 1024 * 1024)
      throw new AppError({
        code: "WECHAT_REMOTE_IMAGE_TOO_LARGE",
        message: "远程正文图片不能超过 10MB",
        statusCode: 413
      });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > 10 * 1024 * 1024)
      throw new AppError({
        code: "WECHAT_REMOTE_IMAGE_TOO_LARGE",
        message: "远程正文图片不能超过 10MB",
        statusCode: 413
      });
    return bytes;
  }

  private async uploadBodyImage(
    bytes: Uint8Array,
    filename: string,
    token: string
  ): Promise<string> {
    if (this.config.mockMode) return `https://mmbiz.qpic.cn/mock/${sha256(bytes).slice(0, 16)}.jpg`;
    const form = new FormData();
    form.append("media", new Blob([Uint8Array.from(bytes).buffer]), filename);
    const result = await this.requestJson<{ url?: string }>(
      `/cgi-bin/media/uploadimg?access_token=${encodeURIComponent(token)}`,
      { method: "POST", body: form }
    );
    if (!result.url) throw this.wechatError(result, "正文图片上传失败");
    return result.url;
  }

  private async uploadPermanentImage(
    bytes: Uint8Array,
    filename: string,
    token: string
  ): Promise<string> {
    if (this.config.mockMode) return "mock-thumb-media-id";
    const form = new FormData();
    form.append("media", new Blob([Uint8Array.from(bytes).buffer]), filename);
    const result = await this.requestJson<{ media_id?: string }>(
      `/cgi-bin/material/add_material?access_token=${encodeURIComponent(token)}&type=image`,
      { method: "POST", body: form }
    );
    if (!result.media_id) throw this.wechatError(result, "封面素材上传失败");
    return result.media_id;
  }

  private async requestJson<T>(pathname: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${this.config.wechatApiBaseUrl}${pathname}`, {
      ...init,
      signal: AbortSignal.timeout(30_000)
    });
    const result = (await response.json()) as T;
    if (!response.ok)
      throw this.wechatError(
        result as Record<string, unknown>,
        `微信接口请求失败（${response.status}）`
      );
    return result;
  }

  private wechatError(result: Record<string, unknown>, fallback: string): AppError {
    const code = Number(result.errcode ?? 0);
    if (code === 40164)
      return new AppError({
        code: "WECHAT_INVALID_IP",
        message: "当前服务器 IP 未加入公众号白名单",
        action: "请将设置页显示的出口 IP 添加到公众号后台：开发 → 基本配置 → IP 白名单。",
        statusCode: 400
      });
    if (code === 40001 || [40013, 40125].includes(code))
      return new AppError({
        code: "WECHAT_INVALID_CREDENTIALS",
        message: "微信公众号 AppID 或 AppSecret 无效",
        action: "请检查设置页公众号配置。",
        statusCode: 400
      });
    if ([48001, 48002, 45009].includes(code))
      return new AppError({
        code: "WECHAT_PERMISSION_DENIED",
        message: "公众号没有该接口权限或已达到调用限制",
        action: "请检查公众号类型、认证状态和接口权限。",
        statusCode: 403
      });
    return new AppError({
      code: "WECHAT_API_ERROR",
      message: fallback,
      retryable: code === -1,
      details: { errcode: code, errmsg: result.errmsg }
    });
  }
}

function firstParagraph(markdown: string): string {
  return (
    markdown
      .split(/\n\s*\n/)
      .map((part) => part.replace(/^[#>*\-\s]+/, "").trim())
      .find((part) => part && !part.startsWith("![")) ?? ""
  );
}

async function assertPublicHostname(hostname: string): Promise<void> {
  const results = await lookup(hostname, { all: true });
  if (!results.length || results.some((result) => isPrivateIp(result.address)))
    throw new AppError({
      code: "WECHAT_REMOTE_IMAGE_SSRF",
      message: "远程图片地址解析到内网，已拒绝下载",
      statusCode: 400
    });
}

function isPrivateIp(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  const normalized = address.toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80:") ||
    normalized.startsWith("::ffff:127.")
  );
}
