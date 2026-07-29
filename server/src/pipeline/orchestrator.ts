import type { JobRunner } from "../jobs/queue.js";
import type { MaterialService } from "../services/materials.js";
import type { WriterService } from "../services/writer.js";
import type { ImageService } from "../services/images.js";
import type { FormatterService } from "../services/formatter.js";
import type { WechatService } from "../services/wechat.js";
import type { ProjectService } from "../services/projects.js";
import type { SettingsService } from "../services/settings.js";

export class PipelineOrchestrator {
  constructor(
    private readonly materials: MaterialService,
    private readonly writer: WriterService,
    private readonly images: ImageService,
    private readonly formatter: FormatterService,
    private readonly wechat: WechatService,
    private readonly projects: ProjectService,
    private readonly settings: SettingsService
  ) {}

  runAll(userId: string, projectId: string): JobRunner {
    return async (context) => {
      const started = Date.now();
      const targetWords = Math.min(
        12_000,
        Math.max(
          1_000,
          Number(this.settings.get(userId, "preferences", "target_words", 3000)) || 3000
        )
      );
      const coverPreset =
        this.settings.get(userId, "preferences", "cover_preset", "").trim() || undefined;
      const illustrationPreset =
        this.settings.get(userId, "preferences", "illustration_preset", "").trim() || undefined;
      const theme =
        this.settings.get(userId, "preferences", "default_theme", "auto").trim() || "auto";
      this.projects.update(userId, projectId, { mode: "auto" });
      context.emit({
        step: "materials",
        type: "pipeline.started",
        progress: 0,
        message: "一键全自动流水线已启动"
      });
      const stages: Array<{ name: string; runner: JobRunner }> = [
        {
          name: "素材分析",
          runner: async ({ emit }) => {
            this.projects.setStep(userId, projectId, "materials", "running", "正在分析素材");
            const summary = await this.materials.analyze(projectId);
            this.projects.setStep(userId, projectId, "materials", "succeeded", "素材已确认");
            emit({
              step: "materials",
              type: "materials.analyzed",
              progress: 100,
              message: "素材分析完成",
              payload: { points: (summary.points as unknown[]).length }
            });
          }
        },
        { name: "标题", runner: this.writer.titlesRunner(userId, projectId, "") },
        {
          name: "正文",
          runner: this.writer.articleRunner(userId, projectId, undefined, targetWords, true)
        },
        { name: "封面", runner: this.images.coverRunner(userId, projectId, coverPreset) },
        {
          name: "配图计划",
          runner: this.images.planRunner(userId, projectId, illustrationPreset)
        },
        { name: "正文配图", runner: this.images.illustrationsRunner(userId, projectId) },
        { name: "排版", runner: this.formatter.formatRunner(userId, projectId, theme) },
        { name: "推送", runner: this.wechat.publishRunner(userId, projectId, {}) }
      ];
      for (const [index, stage] of stages.entries()) {
        context.emit({
          step: stageStep(index),
          type: "pipeline.stage_started",
          progress: Math.round((index / stages.length) * 100),
          message: `开始：${stage.name}`,
          payload: { stage: stage.name }
        });
        await stage.runner(context);
      }
      context.emit({
        step: "publishing",
        type: "pipeline.report",
        progress: 100,
        message: "全自动流水线完成",
        payload: { elapsed_ms: Date.now() - started, stages: stages.map((stage) => stage.name) }
      });
    };
  }
}

function stageStep(
  index: number
): "materials" | "writing" | "images" | "formatting" | "publishing" {
  if (index === 0) return "materials";
  if (index <= 2) return "writing";
  if (index <= 5) return "images";
  if (index === 6) return "formatting";
  return "publishing";
}
