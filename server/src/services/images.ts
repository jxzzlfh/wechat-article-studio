import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import type { JobRunner } from "../jobs/queue.js";
import { AppError } from "../lib/errors.js";
import {
  ensureProjectLayout,
  readUtf8,
  safeResolve,
  sha256,
  writeBytes,
  writeUtf8
} from "../lib/files.js";
import { ArtifactService } from "./artifacts.js";
import {
  IMAGE_RULES_VERSION,
  coverPresets,
  fontRenderingCompatibility,
  illustrationPresets,
  imagePromptHardRules
} from "./image-presets.js";
import type { ImageGenerationService } from "./imagegen.js";
import type { ProjectService } from "./projects.js";
import type { SettingsService } from "./settings.js";

interface CoverDecision {
  type: string;
  palette: string;
  rendering: string;
  text: string;
  mood: string;
  font: string;
  reason: string;
}

export class ImageService {
  private readonly artifacts: ArtifactService;

  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig,
    private readonly generator: ImageGenerationService,
    private readonly projects: ProjectService,
    private readonly settings: SettingsService
  ) {
    this.artifacts = new ArtifactService(db);
  }

  presets(): Record<string, unknown> {
    return {
      version: IMAGE_RULES_VERSION,
      cover: coverPresets,
      illustrations: illustrationPresets
    };
  }

  coverRunner(userId: string, projectId: string, presetId?: string): JobRunner {
    return async ({ emit }) => {
      this.projects.setStep(userId, projectId, "images", "running", "正在生成封面");
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      const article = await this.article(root);
      const title = article.match(/^#\s+(.+)$/m)?.[1] ?? "公众号文章";
      const decision = decideCover(article, presetId);
      const prompt = buildCoverPrompt(title, article, decision);
      const promptRelative = `prompts/images/00-cover-${Date.now()}.md`;
      await writeUtf8(safeResolve(root, promptRelative), prompt);
      emit({
        step: "images",
        type: "images.prompt_saved",
        progress: 10,
        message: "封面 Prompt 已留档",
        payload: { path: promptRelative, decision }
      });
      const generated = await this.generator.generate(userId, prompt, 2350, 1000);
      const imageRelative = `images/cover/cover-v${Date.now()}.png`;
      await writeBytes(safeResolve(root, imageRelative), generated.bytes);
      const metadata = {
        ...generated,
        bytes: generated.bytes.byteLength,
        prompt_path: promptRelative,
        prompt_hash: sha256(prompt),
        decision,
        rules_version: IMAGE_RULES_VERSION
      };
      this.artifacts.record(projectId, "image.cover", imageRelative, generated.bytes, metadata);
      this.projects.setStep(
        userId,
        projectId,
        "images",
        "awaiting_user",
        "封面已生成，可继续生成正文配图"
      );
      emit({
        step: "images",
        type: "images.cover_ready",
        progress: 100,
        message: "封面已生成（2350×1000）",
        payload: { path: imageRelative, metadata }
      });
    };
  }

  planRunner(userId: string, projectId: string, presetId?: string): JobRunner {
    return async ({ emit }) => {
      this.projects.get(userId, projectId);
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      const article = await this.article(root);
      const preset =
        illustrationPresets.find((item) => item.id === presetId) ??
        chooseIllustrationPreset(article);
      const headings = [...article.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1]!).slice(0, 8);
      const desired = Math.max(1, Math.min(5, Math.ceil(countWords(article) / 1200)));
      const anchors = headings.length ? headings.slice(0, desired) : ["正文第一部分"];
      this.db.raw.prepare("DELETE FROM illustrations WHERE project_id=?").run(projectId);
      const insert = this.db.raw.prepare(
        "INSERT INTO illustrations(id,project_id,order_index,anchor,type,style,palette,status,metadata_json) VALUES(?,?,?,?,?,?,?,?,?)"
      );
      const plan = anchors.map((anchor, index) => {
        const id = randomUUID();
        const type = /步骤|流程/.test(anchor)
          ? "flowchart"
          : /对比|区别/.test(anchor)
            ? "comparison"
            : preset.type;
        const item = {
          id,
          order_index: index,
          anchor,
          type,
          style: preset.style,
          palette: preset.palette,
          content: `解释“${anchor}”的核心信息`,
          status: "planned"
        };
        insert.run(
          id,
          projectId,
          index,
          anchor,
          type,
          preset.style,
          preset.palette,
          "planned",
          JSON.stringify({ content: item.content })
        );
        return item;
      });
      await writeUtf8(
        safeResolve(root, "images/illustration-plan.json"),
        JSON.stringify(
          {
            version: IMAGE_RULES_VERSION,
            preset,
            ratio: /生活|情感|文化|旅行/.test(article) ? "4:3" : "16:9",
            plan
          },
          null,
          2
        )
      );
      emit({
        step: "images",
        type: "images.plan_ready",
        progress: 100,
        message: `已规划 ${plan.length} 张正文配图`,
        payload: { preset, plan }
      });
    };
  }

  illustrationsRunner(userId: string, projectId: string): JobRunner {
    return async ({ emit }) => {
      this.projects.get(userId, projectId);
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      const article = await this.article(root);
      const rows = this.db.raw
        .prepare("SELECT * FROM illustrations WHERE project_id=? ORDER BY order_index")
        .all(projectId) as Array<{
        id: string;
        order_index: number;
        anchor: string;
        type: string;
        style: string;
        palette: string | null;
        metadata_json: string;
      }>;
      if (!rows.length)
        throw new AppError({
          code: "IMAGE_PLAN_REQUIRED",
          message: "请先生成正文配图计划",
          statusCode: 400
        });
      const isFourThree = /生活|情感|文化|旅行/.test(article);
      const [width, height] = isFourThree ? [1600, 1200] : [1920, 1080];
      const concurrency = Math.min(
        4,
        Math.max(1, Number(this.settings.get(userId, "preferences", "image_concurrency", 2)) || 2)
      );
      let completed = 0;
      const runOne = async (row: (typeof rows)[number]): Promise<void> => {
        const meta = JSON.parse(row.metadata_json) as { content?: string };
        const prompt = buildIllustrationPrompt(row, meta.content ?? row.anchor, width, height);
        const promptRelative = `prompts/images/${String(row.order_index + 1).padStart(2, "0")}-${row.type}-${row.id}.md`;
        await writeUtf8(safeResolve(root, promptRelative), prompt);
        try {
          const generated = await this.generator.generate(userId, prompt, width, height);
          const imageRelative = `images/illustrations/${String(row.order_index + 1).padStart(2, "0")}-${row.type}-${row.id}.png`;
          await writeBytes(safeResolve(root, imageRelative), generated.bytes);
          const metadata = {
            ...generated,
            bytes: generated.bytes.byteLength,
            prompt_hash: sha256(prompt),
            rules_version: IMAGE_RULES_VERSION
          };
          this.db.raw
            .prepare(
              "UPDATE illustrations SET prompt_path=?,image_path=?,status='succeeded',metadata_json=? WHERE id=?"
            )
            .run(promptRelative, imageRelative, JSON.stringify(metadata), row.id);
          this.artifacts.record(
            projectId,
            `image.illustration.${row.id}`,
            imageRelative,
            generated.bytes,
            { ...metadata, anchor: row.anchor, prompt_path: promptRelative }
          );
        } catch (error) {
          this.db.raw
            .prepare(
              "UPDATE illustrations SET prompt_path=?,status='failed',metadata_json=? WHERE id=?"
            )
            .run(
              promptRelative,
              JSON.stringify({ error: error instanceof Error ? error.message : "生图失败" }),
              row.id
            );
        }
        completed++;
        emit({
          step: "images",
          type: "images.illustration_progress",
          progress: Math.round((completed / rows.length) * 100),
          message: `正文配图 ${completed}/${rows.length} 已处理`,
          payload: { id: row.id }
        });
      };
      for (let index = 0; index < rows.length; index += concurrency)
        await Promise.all(rows.slice(index, index + concurrency).map(runOne));
      const failed = (
        this.db.raw
          .prepare(
            "SELECT COUNT(*) AS count FROM illustrations WHERE project_id=? AND status='failed'"
          )
          .get(projectId) as { count: number }
      ).count;
      this.projects.setStep(
        userId,
        projectId,
        "images",
        failed ? "awaiting_user" : "succeeded",
        failed ? `${failed} 张配图待处理` : "封面和配图已完成"
      );
    };
  }

  list(userId: string, projectId: string): Record<string, unknown>[] {
    this.projects.get(userId, projectId);
    return this.db.raw
      .prepare("SELECT * FROM illustrations WHERE project_id=? ORDER BY order_index")
      .all(projectId) as Record<string, unknown>[];
  }

  async replace(
    userId: string,
    projectId: string,
    imageId: string,
    bytes: Uint8Array
  ): Promise<Record<string, unknown>> {
    this.projects.get(userId, projectId);
    const root = await ensureProjectLayout(this.config.dataDir, projectId);
    const metadata = await sharp(bytes).metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      !["png", "jpeg", "webp"].includes(metadata.format ?? "")
    ) {
      throw new AppError({
        code: "IMAGE_REPLACEMENT_INVALID",
        message: "替换图片必须是 PNG、JPEG 或 WebP",
        statusCode: 415
      });
    }
    const cover = imageId === "cover";
    if (cover && (metadata.width !== 2350 || metadata.height !== 1000))
      throw new AppError({
        code: "IMAGE_COVER_SIZE",
        message: "封面必须是 2350×1000 像素",
        statusCode: 400
      });
    const relative = cover
      ? `images/cover/upload-${Date.now()}.${metadata.format}`
      : `images/illustrations/upload-${imageId}-${Date.now()}.${metadata.format}`;
    await writeBytes(safeResolve(root, relative), bytes);
    if (cover)
      this.artifacts.record(projectId, "image.cover", relative, bytes, {
        uploaded: true,
        width: metadata.width,
        height: metadata.height
      });
    else {
      const result = this.db.raw
        .prepare(
          "UPDATE illustrations SET image_path=?,status='succeeded',metadata_json=? WHERE project_id=? AND id=?"
        )
        .run(
          relative,
          JSON.stringify({ uploaded: true, width: metadata.width, height: metadata.height }),
          projectId,
          imageId
        );
      if (!result.changes)
        throw new AppError({ code: "IMAGE_NOT_FOUND", message: "配图不存在", statusCode: 404 });
    }
    return { path: relative, width: metadata.width, height: metadata.height };
  }

  private async article(root: string): Promise<string> {
    try {
      return await readUtf8(safeResolve(root, "writing/article.final.md"));
    } catch {
      throw new AppError({
        code: "WRITING_ARTICLE_REQUIRED",
        message: "请先完成文章创作",
        statusCode: 400
      });
    }
  }
}

function decideCover(article: string, presetId?: string): CoverDecision {
  const preset = coverPresets.find((item) => item.id === presetId);
  const base =
    preset ??
    (/AI|技术|编程|系统|数据/.test(article)
      ? coverPresets[0]
      : /情感|成长|生活/.test(article)
        ? coverPresets[16]
        : coverPresets[2]);
  if (!base) throw new Error("Missing cover preset");
  let font =
    base.rendering === "hand-drawn"
      ? "handwritten"
      : base.rendering === "screen-print"
        ? "display"
        : "clean";
  if (!fontRenderingCompatibility[font]?.includes(base.rendering!)) font = "display";
  return {
    type: /故事|经历|生活/.test(article) ? "scene" : "conceptual",
    palette: base.palette!,
    rendering: base.rendering!,
    text: "title-only",
    mood: /评论|警醒/.test(article) ? "bold" : "balanced",
    font,
    reason: preset ? `采用预设：${base.name!}` : "根据文章主题自动匹配"
  };
}

function buildCoverPrompt(title: string, article: string, decision: CoverDecision): string {
  return `---\ntype: cover\nrules_version: ${IMAGE_RULES_VERSION}\n---\n公众号封面，精确 2350x1000，比例 2.35:1。\n标题：${title}\n内容摘要：${article.replace(/[#*`>\n]/g, " ").slice(0, 260)}\n类型：${decision.type}\n色板：${decision.palette}\n渲染：${decision.rendering}\n文字层级：${decision.text}\n情绪：${decision.mood}\n字体：${decision.font}\n${imagePromptHardRules}\n标题必须准确、醒目，不发明英文副标题。`;
}

function chooseIllustrationPreset(article: string): (typeof illustrationPresets)[number] {
  if (/API|系统|架构|技术|编程/.test(article))
    return illustrationPresets.find((item) => item.id === "tech-explainer")!;
  if (/故事|情感|经历/.test(article))
    return illustrationPresets.find((item) => item.id === "storytelling")!;
  return illustrationPresets[0]!;
}

function buildIllustrationPrompt(
  row: { anchor: string; type: string; style: string; palette: string | null },
  content: string,
  width: number,
  height: number
): string {
  return `公众号正文配图，${width}x${height}。\n插入位置：${row.anchor}\n信息结构：${row.type}\n视觉风格：${row.style}\n色板：${row.palette ?? "沿用风格默认色"}\n需要表达：${content}\n${imagePromptHardRules}\n移动端阅读时标题、分区和核心结论一眼可辨，不堆叠段落式小字。`;
}

function countWords(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length + (text.match(/[A-Za-z]+/g) ?? []).length;
}
