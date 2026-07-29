import type { AppConfig } from "../config.js";
import type { StudioDatabase } from "../db/database.js";
import { AppError } from "../lib/errors.js";
import { ensureProjectLayout, readUtf8, safeResolve, writeUtf8 } from "../lib/files.js";
import {
  WRITER_PROMPT_VERSION,
  articlePlanPrompt,
  revisionPrompt,
  sectionPrompt,
  titlePrompt
} from "../prompts/writer/v1.js";
import type { JobRunner } from "../jobs/queue.js";
import { ArtifactService } from "./artifacts.js";
import type { LlmService } from "./llm.js";
import type { ProjectService } from "./projects.js";

interface TitleResult {
  strategy: Record<string, unknown>;
  titles: Array<{ id: string; title: string; type: string; reason: string; score: number }>;
  recommended_id: string;
}

interface ArticlePlan {
  audience: string;
  thesis: string;
  facts: Array<{ claim: string; source: string }>;
  sections: Array<{ heading: string; purpose: string; target_words: number }>;
  ending: string;
}

export class WriterService {
  private readonly artifacts: ArtifactService;

  constructor(
    private readonly db: StudioDatabase,
    private readonly config: AppConfig,
    private readonly llm: LlmService,
    private readonly projects: ProjectService
  ) {
    this.artifacts = new ArtifactService(db);
  }

  titlesRunner(userId: string, projectId: string, instruction: string): JobRunner {
    return async ({ emit }) => {
      this.projects.setStep(userId, projectId, "writing", "running", "正在生成标题");
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      const material = await this.confirmedMaterial(root);
      const prompt = titlePrompt(material, instruction);
      const promptPath = `prompts/writer/01-titles-${Date.now()}.md`;
      await writeUtf8(safeResolve(root, promptPath), prompt);
      emit({
        step: "writing",
        type: "writing.prompt_saved",
        progress: 10,
        message: "标题 Prompt 已留档",
        payload: { path: promptPath, version: WRITER_PROMPT_VERSION }
      });
      const mock = mockTitles();
      const result = await this.llm.json<TitleResult>(userId, prompt, mock);
      validateTitles(result);
      const outputPath = "writing/titles.json";
      const content = JSON.stringify(
        { ...result, prompt_version: WRITER_PROMPT_VERSION, selected_id: null },
        null,
        2
      );
      await writeUtf8(safeResolve(root, outputPath), content);
      this.artifacts.record(projectId, "writing.titles", outputPath, content, {
        prompt_version: WRITER_PROMPT_VERSION
      });
      this.projects.setStep(
        userId,
        projectId,
        "writing",
        "awaiting_user",
        "请选择一个标题后生成正文"
      );
      emit({
        step: "writing",
        type: "writing.titles_ready",
        progress: 100,
        message: "3 个标题已生成",
        payload: result as unknown as Record<string, unknown>
      });
    };
  }

  articleRunner(
    userId: string,
    projectId: string,
    selectedId: string | undefined,
    targetWords: number,
    autoSelect = false
  ): JobRunner {
    return async ({ emit }) => {
      const root = await ensureProjectLayout(this.config.dataDir, projectId);
      const titlesPath = safeResolve(root, "writing/titles.json");
      const titleResult = JSON.parse(await readUtf8(titlesPath)) as TitleResult & {
        selected_id?: string | null;
      };
      const chosenId = selectedId ?? (autoSelect ? titleResult.recommended_id : undefined);
      const selected = titleResult.titles.find((title) => title.id === chosenId);
      if (!selected)
        throw new AppError({
          code: "WRITING_TITLE_REQUIRED",
          message: "请先选择一个标题",
          statusCode: 400
        });
      titleResult.selected_id = selected.id;
      await writeUtf8(titlesPath, JSON.stringify(titleResult, null, 2));
      const material = await this.confirmedMaterial(root);
      this.projects.setStep(userId, projectId, "writing", "running", "正在规划和分节创作");
      const planPrompt = articlePlanPrompt(material, selected.title, targetWords);
      const planPromptPath = `prompts/writer/02-plan-${Date.now()}.md`;
      await writeUtf8(safeResolve(root, planPromptPath), planPrompt);
      const plan = await this.llm.json<ArticlePlan>(userId, planPrompt, mockPlan(targetWords));
      if (!plan.sections?.length)
        throw new AppError({
          code: "LLM_INVALID_PLAN",
          message: "模型没有生成有效文章结构",
          retryable: true
        });
      const planPath = "writing/plan.json";
      const planContent = JSON.stringify(plan, null, 2);
      await writeUtf8(safeResolve(root, planPath), planContent);
      emit({
        step: "writing",
        type: "writing.plan_ready",
        progress: 15,
        message: `文章规划完成，共 ${plan.sections.length} 节`,
        payload: { sections: plan.sections.length }
      });

      const sections: string[] = [];
      for (const [index, section] of plan.sections.entries()) {
        const prompt = sectionPrompt({
          title: selected.title,
          plan: planContent,
          material,
          heading: section.heading,
          purpose: section.purpose,
          previousSummary: sections.map((item) => item.slice(0, 180)).join("；"),
          targetWords: section.target_words
        });
        const promptPath = `prompts/writer/03-section-${String(index + 1).padStart(2, "0")}.md`;
        await writeUtf8(safeResolve(root, promptPath), prompt);
        const sectionText = await this.llm.text(
          userId,
          prompt,
          mockSection(section.heading, section.purpose, index, section.target_words)
        );
        sections.push(sectionText.trim());
        await writeUtf8(
          safeResolve(root, `writing/section-${String(index + 1).padStart(2, "0")}.md`),
          sectionText
        );
        emit({
          step: "writing",
          type: "writing.section",
          progress: 15 + Math.round(((index + 1) / plan.sections.length) * 65),
          message: `已完成第 ${index + 1}/${plan.sections.length} 节：${section.heading}`,
          payload: { index, heading: section.heading, markdown: sectionText }
        });
      }
      const sourceArticle = `# ${selected.title}\n\n${sections.join("\n\n")}\n`;
      await writeUtf8(safeResolve(root, "writing/article.source.md"), sourceArticle);
      const report = qualityReport(sourceArticle, plan);
      await writeUtf8(
        safeResolve(root, "writing/quality-report.json"),
        JSON.stringify(report, null, 2)
      );
      emit({
        step: "writing",
        type: "writing.quality_checked",
        progress: 85,
        message: `终检完成，发现 ${report.issues.length} 项可改进内容`,
        payload: report
      });
      let finalArticle = sourceArticle;
      if (report.blocking && !this.config.mockMode) {
        finalArticle = await this.llm.text(
          userId,
          revisionPrompt(sourceArticle, JSON.stringify(report)),
          sourceArticle
        );
      }
      const finalPath = "writing/article.final.md";
      await writeUtf8(safeResolve(root, finalPath), finalArticle);
      this.artifacts.record(projectId, "writing.article", finalPath, finalArticle, {
        title: selected.title,
        target_words: targetWords,
        actual_characters: countChineseWords(finalArticle),
        prompt_version: WRITER_PROMPT_VERSION
      });
      this.db.raw
        .prepare(
          "UPDATE projects SET title=?, article_version=article_version+1, updated_at=? WHERE id=?"
        )
        .run(selected.title, new Date().toISOString(), projectId);
      this.projects.markDownstreamStale(userId, projectId, "writing");
      this.projects.setStep(
        userId,
        projectId,
        "writing",
        autoSelect ? "succeeded" : "awaiting_user",
        "正文已生成，可编辑确认"
      );
      emit({
        step: "writing",
        type: "writing.article_ready",
        progress: 100,
        message: "正文已生成并落盘",
        payload: {
          path: finalPath,
          title: selected.title,
          characters: countChineseWords(finalArticle)
        }
      });
    };
  }

  async saveArticle(
    userId: string,
    projectId: string,
    markdown: string
  ): Promise<Record<string, unknown>> {
    this.projects.get(userId, projectId);
    if (!markdown.trim().startsWith("# "))
      throw new AppError({
        code: "WRITING_INVALID_MARKDOWN",
        message: "文章需要以一级标题开头",
        statusCode: 400
      });
    const root = await ensureProjectLayout(this.config.dataDir, projectId);
    const versionRow = this.db.raw
      .prepare("SELECT article_version FROM projects WHERE id=?")
      .get(projectId) as { article_version: number };
    const version = versionRow.article_version + 1;
    const versionPath = `writing/article.v${version}.md`;
    await writeUtf8(safeResolve(root, versionPath), markdown);
    await writeUtf8(safeResolve(root, "writing/article.final.md"), markdown);
    this.artifacts.record(projectId, "writing.article", versionPath, markdown, {
      version,
      edited: true
    });
    this.db.raw
      .prepare("UPDATE projects SET article_version=?, updated_at=? WHERE id=?")
      .run(version, new Date().toISOString(), projectId);
    this.projects.markDownstreamStale(userId, projectId, "writing");
    // 保存版本即确认创作结果：把 writing 步骤从「待确认」推进到「已完成」，
    // 否则该步骤会永远停在 awaiting_user，下游也就无法基于已确认正文继续推进。
    this.projects.setStep(userId, projectId, "writing", "succeeded", "正文已确认");
    return { version, path: versionPath, characters: countChineseWords(markdown) };
  }

  async getArticle(userId: string, projectId: string): Promise<Record<string, unknown>> {
    this.projects.get(userId, projectId);
    const root = await ensureProjectLayout(this.config.dataDir, projectId);
    // 标题与正文是两个独立产物：刚生成标题时 article.final.md 尚未落盘
    // （正文由 articleRunner 写入）。必须分开读取，否则读不到正文会连带把
    // 已生成的 titles.json 一起吞成 null，导致前端「3 个标题不出现」。
    let markdown = "";
    let titles: unknown = null;
    try {
      markdown = await readUtf8(safeResolve(root, "writing/article.final.md"));
    } catch {
      /* 正文尚未生成，保持空字符串 */
    }
    try {
      titles = JSON.parse(await readUtf8(safeResolve(root, "writing/titles.json"))) as unknown;
    } catch {
      /* 标题尚未生成，保持 null */
    }
    return { markdown, titles };
  }

  private async confirmedMaterial(root: string): Promise<string> {
    try {
      return await readUtf8(safeResolve(root, "analysis/confirmed-materials.txt"));
    } catch {
      throw new AppError({
        code: "MATERIAL_ANALYSIS_REQUIRED",
        message: "请先完成素材分析",
        statusCode: 400
      });
    }
  }
}

function validateTitles(result: TitleResult): void {
  if (
    result.titles?.length !== 3 ||
    !result.titles.every((title) => title.id && title.title && title.type)
  ) {
    throw new AppError({
      code: "LLM_INVALID_TITLES",
      message: "模型没有返回 3 个有效标题",
      retryable: true
    });
  }
  if (!result.titles.some((title) => title.id === result.recommended_id))
    result.recommended_id = result.titles[0]!.id;
}

function mockTitles(): TitleResult {
  return {
    strategy: {
      angle: "把复杂流程讲成普通创作者能执行的五步工作台",
      audience: "公众号运营者",
      emotion: "清醒与可控",
      styles: ["硬核降维型", "干货清单型"],
      keywords: ["公众号", "内容创作", "自动化"],
      share_reason: "能直接照着搭建自己的创作流程"
    },
    titles: [
      {
        id: "t1",
        title: "写一篇公众号文章，最累的可能根本不是写字",
        type: "反常识型",
        reason: "从流程成本切入",
        score: 94
      },
      {
        id: "t2",
        title: "从素材到草稿箱：普通人也能用的公众号创作流水线",
        type: "干货利益型",
        reason: "收益明确且利于搜索",
        score: 96
      },
      {
        id: "t3",
        title: "我把公众号创作拆成五步后，终于不再反复返工",
        type: "情绪共鸣型",
        reason: "贴近创作者真实痛点",
        score: 91
      }
    ],
    recommended_id: "t2"
  };
}

function mockPlan(targetWords: number): ArticlePlan {
  const headings = [
    "真正拖慢创作的，是散落在各处的决定",
    "第一步先让素材变得可用",
    "写作不能只追求一次性长输出",
    "图片和排版要服务阅读",
    "推送之前，把不可逆的风险关在门外"
  ];
  return {
    audience: "需要稳定生产公众号内容的普通创作者",
    thesis: "把创作拆成可检查、可恢复的流水线，质量和效率才会同时提升。",
    facts: [],
    sections: headings.map((heading) => ({
      heading,
      purpose: `围绕“${heading}”给出解释和可执行方法`,
      target_words: Math.round(targetWords / headings.length)
    })),
    ending: "提醒读者从一个可复用步骤开始，而不是继续堆工具。"
  };
}

function mockSection(heading: string, purpose: string, index: number, targetWords: number): string {
  const paragraphs = [
    `## ${heading}`,
    `很多人第一次做内容自动化，会先去找一个“什么都能做”的工具。真正开始以后才发现，耗时间的地方并不神秘：素材放在哪里、标题由谁决定、图片插在哪一段、失败后从哪里继续，这些小决定每天都在重复。`,
    `${purpose}。把这件事单独拿出来，是因为创作质量并不只发生在写字那十几分钟里。输入没有整理好，模型会猜；过程没有留档，修改会失去依据；输出没有检查，问题就会被一路带到发布环节。`,
    `一个更稳妥的做法，是让每一步都有看得见的输入和产物。素材保留原件，文章保存版本，图片先留 Prompt，排版保存 HTML。这样做看似多了几个文件，实际省掉的是最昂贵的返工。`,
    `举个常见场景：文章已经排好版，才发现标题需要调整。如果系统知道文章版本变了，就应该把配图、排版和推送标成“需要重跑”，而不是假装旧结果仍然有效。这个提示比任何花哨的动画都有价值。`,
    `第 ${index + 1} 个原则可以概括成一句话：让流程替你记住上下文，让人只负责需要判断的部分。`
  ];
  let round = 1;
  while (countChineseWords(paragraphs.join("\n\n")) < targetWords * 0.85) {
    paragraphs.push(
      `落到第 ${round} 轮实践，可以先写清楚这一环节的输入、执行人、输出文件和失败后的继续位置。然后只选择一个真实项目跑通，记录每次人工判断发生在哪里。等这些判断稳定下来，再把规则固化进系统。这样做不会掩盖问题，也能避免为了追求一次成功而失去后续维护能力。`,
      `检查结果时，不只看页面是否显示“成功”，还要打开实际产物，核对文字、图片、版本号和下游状态是否一致。只要其中一项不一致，就把当前步骤留在可恢复状态，并给出下一步动作。第 ${round} 轮复盘的目的，是让下次处理同类内容时少做一次重复决定。`
    );
    round++;
  }
  return paragraphs.join("\n\n");
}

function qualityReport(
  article: string,
  plan: ArticlePlan
): { blocking: boolean; issues: Array<Record<string, unknown>>; metrics: Record<string, number> } {
  const banned = [
    "在这个瞬息万变的时代",
    "随着社会的发展",
    "不难发现",
    "值得一提的是",
    "总而言之",
    "综上所述",
    "希望本文对你有帮助"
  ];
  const issues: Array<Record<string, unknown>> = [];
  for (const phrase of banned)
    if (article.includes(phrase))
      issues.push({ rule: "banned_phrase", phrase, severity: "warning" });
  const contrastCount = (article.match(/不是.{0,30}而是/g) ?? []).length;
  if (contrastCount > 2)
    issues.push({ rule: "contrast_overuse", count: contrastCount, severity: "warning" });
  const headings = [...article.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1]);
  const duplicateHeadings = headings.filter(
    (heading, index) => headings.indexOf(heading) !== index
  );
  if (duplicateHeadings.length)
    issues.push({ rule: "duplicate_heading", values: duplicateHeadings, severity: "blocking" });
  if (headings.length < Math.min(3, plan.sections.length))
    issues.push({ rule: "missing_sections", severity: "blocking" });
  const targetWords = plan.sections.reduce((total, section) => total + section.target_words, 0);
  const characters = countChineseWords(article);
  if (characters < targetWords * 0.8)
    issues.push({
      rule: "article_too_short",
      actual: characters,
      target: targetWords,
      severity: "blocking"
    });
  return {
    blocking: issues.some((issue) => issue.severity === "blocking"),
    issues,
    metrics: {
      characters,
      target_words: targetWords,
      headings: headings.length,
      contrast_count: contrastCount
    }
  };
}

function countChineseWords(text: string): number {
  return (text.match(/[\u4e00-\u9fff]/g) ?? []).length + (text.match(/[A-Za-z]+/g) ?? []).length;
}
