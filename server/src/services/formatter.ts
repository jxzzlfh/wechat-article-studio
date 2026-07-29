import { cp, mkdir, readFile } from "node:fs/promises";
import { spawn, spawnSync } from "node:child_process";
import sanitizeHtml from "sanitize-html";
import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import type { JobRunner } from "../jobs/queue.js";
import { AppError } from "../lib/errors.js";
import { ensureProjectLayout, readUtf8, safeResolve, sha256, writeUtf8 } from "../lib/files.js";
import { ArtifactService } from "./artifacts.js";
import type { ProjectService } from "./projects.js";
import { FORMATTER_VERSION, m1Themes, recommendThemes, themeCatalog } from "./themes.js";

export class FormatterService {
  private readonly artifacts: ArtifactService;

  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig,
    private readonly projects: ProjectService
  ) {
    this.artifacts = new ArtifactService(db);
  }

  async themes(userId?: string, projectId?: string): Promise<Record<string, unknown>> {
    let recommendations: ReturnType<typeof recommendThemes> = [];
    if (projectId) {
      if (!userId) throw new Error("userId is required for project theme recommendations");
      this.projects.get(userId, projectId);
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      try {
        recommendations = recommendThemes(
          await readUtf8(safeResolve(root, "writing/article.final.md"))
        );
      } catch {
        recommendations = [];
      }
    }
    return {
      formatter_version: FORMATTER_VERSION,
      count: m1Themes.length,
      themes: themeCatalog(),
      recommendations
    };
  }

  formatRunner(userId: string, projectId: string, theme = "auto"): JobRunner {
    return async ({ emit }) => {
      this.projects.get(userId, projectId);
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      let article: string;
      try {
        article = await readUtf8(safeResolve(root, "writing/article.final.md"));
      } catch {
        throw new AppError({
          code: "FORMAT_ARTICLE_REQUIRED",
          message: "请先完成文章创作",
          statusCode: 400
        });
      }
      const selectedTheme = theme === "auto" ? recommendThemes(article)[0]!.id : theme;
      if (!(m1Themes as readonly string[]).includes(selectedTheme))
        throw new AppError({
          code: "FORMAT_THEME_NOT_ALLOWED",
          message: "该主题不在 M1 画廊中",
          statusCode: 400
        });
      const recommendations = recommendThemes(article);
      this.projects.setStep(
        userId,
        projectId,
        "formatting",
        "running",
        `正在使用“${selectedTheme}”排版`
      );
      const markdownWithImages = this.insertImages(projectId, article);
      const normalizedPath = safeResolve(root, "formatting/article.normalized.md");
      await writeUtf8(normalizedPath, markdownWithImages);
      const before = await readUtf8(normalizedPath);
      await runProcess(
        resolvePythonCommand(),
        [
          safeResolve(this.config.vendorDir, "scripts/zh_punctuation_fix.py"),
          normalizedPath,
          "--write"
        ],
        this.config.vendorDir,
        30_000
      );
      const normalized = await readUtf8(normalizedPath);
      const punctuationFixes = characterDiffCount(before, normalized);
      emit({
        step: "formatting",
        type: "format.punctuation",
        progress: 20,
        message: `标点质检完成，修复 ${punctuationFixes} 处`,
        payload: { fixes: punctuationFixes }
      });
      const articleHash = sha256(normalized);
      const outputBase = safeResolve(
        root,
        `formatting/themes/${selectedTheme}/${articleHash.slice(0, 12)}`
      );
      const outputDir = safeResolve(outputBase, "article.normalized");
      const existing = safeResolve(outputDir, "article.html");
      try {
        await readFile(existing);
        emit({
          step: "formatting",
          type: "format.cache_hit",
          progress: 70,
          message: "命中排版缓存"
        });
      } catch {
        await mkdir(outputBase, { recursive: true });
        await runProcess(
          resolvePythonCommand(),
          [
            safeResolve(this.config.vendorDir, "scripts/format.py"),
            "--input",
            normalizedPath,
            "--theme",
            selectedTheme,
            "--vault-root",
            root,
            "--output",
            outputBase,
            "--no-open"
          ],
          this.config.vendorDir,
          90_000
        );
      }
      let html = await readFile(existing, "utf8");
      html = sanitizeFragment(html);
      const fragmentRelative = "formatting/wechat-fragment.html";
      try {
        await cp(safeResolve(outputDir, "images"), safeResolve(root, "formatting/images"), {
          recursive: true,
          force: true
        });
      } catch {
        // Articles without images do not create an images directory.
      }
      await writeUtf8(safeResolve(root, fragmentRelative), html);
      const previewRelative = `formatting/themes/${selectedTheme}/${articleHash.slice(0, 12)}/article.normalized/preview.html`;
      this.artifacts.record(projectId, "formatting.html", fragmentRelative, html, {
        theme: selectedTheme,
        recommendations,
        punctuation_fixes: punctuationFixes,
        formatter_version: FORMATTER_VERSION,
        article_hash: articleHash,
        preview_path: previewRelative
      });
      this.projects.setStep(userId, projectId, "formatting", "succeeded", "微信 HTML 已生成");
      emit({
        step: "formatting",
        type: "format.ready",
        progress: 100,
        message: "微信兼容 HTML 已生成",
        payload: {
          theme: selectedTheme,
          recommendations,
          fragment_path: fragmentRelative,
          preview_path: previewRelative,
          punctuation_fixes: punctuationFixes
        }
      });
    };
  }

  async preview(
    userId: string,
    projectId: string,
    theme: string
  ): Promise<{ html: string; theme: string }> {
    if (!(m1Themes as readonly string[]).includes(theme))
      throw new AppError({
        code: "FORMAT_THEME_NOT_ALLOWED",
        message: "该主题不在 M1 画廊中",
        statusCode: 400
      });
    const runner = this.formatRunner(userId, projectId, theme);
    await runner({ jobId: "preview", projectId, userId, emit: () => undefined });
    const root = await ensureProjectLayout(this.config.dataDir, projectId);
    return { html: await readUtf8(safeResolve(root, "formatting/wechat-fragment.html")), theme };
  }

  private insertImages(projectId: string, article: string): string {
    const rows = this.db.raw
      .prepare(
        "SELECT anchor,image_path,status FROM illustrations WHERE project_id=? AND status='succeeded' ORDER BY order_index"
      )
      .all(projectId) as Array<{ anchor: string; image_path: string; status: string }>;
    let result = article;
    for (const row of rows) {
      const marker = `## ${row.anchor}`;
      const image = `\n\n![${row.anchor}配图](../${row.image_path.replace(/\\/g, "/")})`;
      const index = result.indexOf(marker);
      if (index >= 0) {
        const lineEnd = result.indexOf("\n", index);
        result = `${result.slice(0, lineEnd)}${image}${result.slice(lineEnd)}`;
      } else result += image;
    }
    return result;
  }
}

function characterDiffCount(before: string, after: string): number {
  const length = Math.max(before.length, after.length);
  let changed = 0;
  for (let index = 0; index < length; index++) if (before[index] !== after[index]) changed++;
  return changed;
}

function sanitizeFragment(html: string): string {
  return sanitizeHtml(html, {
    // `img` is intentionally allowed: format.py emits <img src="images/..."> for
    // body illustrations, and WechatService.uploadBodyImages uploads those files
    // to WeChat and rewrites the src before pushing. sanitize-html omits `img`
    // from its defaults, so without listing it here every body image was dropped
    // and the draft box ended up with text only. XSS safety is preserved because
    // allowedAttributes excludes event handlers (onerror, etc.) and allowedSchemes
    // strips javascript:/vbscript: URLs while keeping relative and https/data srcs.
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      "img",
      "section",
      "figure",
      "figcaption",
      "mark",
      "video",
      "source"
    ]),
    allowedAttributes: {
      "*": ["style", "src", "alt", "href", "title", "width", "height", "data-role"],
      a: ["target", "rel"]
    },
    allowedSchemes: ["http", "https", "data"],
    allowedSchemesByTag: { img: ["http", "https", "data"] },
    allowProtocolRelative: false
  });
}

/**
 * Resolve a usable Python interpreter once and cache it.
 *
 * Debian/`node:*-slim` images ship `python3` but no `python` symlink, so the
 * historical hard-coded `python` command failed with ENOENT and surfaced as
 * "无法启动 Python 排版引擎". Probe `$PYTHON`, then `python3`, then `python`,
 * picking the first one that actually starts.
 */
let resolvedPython: string | null = null;

function resolvePythonCommand(): string {
  if (resolvedPython) return resolvedPython;
  const candidates = [process.env.PYTHON, "python3", "python"].filter(
    (c): c is string => typeof c === "string" && c.trim() !== ""
  );
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["--version"], {
      encoding: "utf8",
      shell: false,
      timeout: 5_000,
      windowsHide: true
    });
    // WindowsApps may expose a python3.exe launcher stub that starts but exits 9009.
    // Only a successful version probe proves the interpreter is usable.
    if (probe.error === undefined && probe.status === 0) {
      resolvedPython = candidate;
      return candidate;
    }
  }
  // Nothing found — fall back to python3 and let runProcess surface a clear error.
  resolvedPython = "python3";
  return resolvedPython;
}

async function runProcess(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8" }
    });
    let output = "";
    let error = "";
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-100_000);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      error = (error + chunk.toString("utf8")).slice(-100_000);
    });
    child.on("error", (cause) => {
      clearTimeout(timer);
      reject(
        new AppError({
          code: "FORMAT_PROCESS_START_FAILED",
          message: "无法启动 Python 排版引擎",
          action: "请确认容器/系统已安装 python3 及 markdown 模块。",
          details: { command, cause: cause.message },
          statusCode: 500
        })
      );
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(output);
      else
        reject(
          new AppError({
            code: "FORMAT_PROCESS_FAILED",
            message: "排版引擎执行失败",
            action: "请检查文章 Markdown 和容器内 Python 依赖。",
            details: { code, stderr: error.slice(-2000) },
            retryable: true
          })
        );
    });
  });
}
