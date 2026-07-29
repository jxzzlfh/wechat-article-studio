export const WRITER_PROMPT_VERSION = "miao-bi-pro-v1";

export const coreWritingRules = `
你是资深微信公众号主编。文章必须有观点、细节、信息密度和传播价值，同时严格忠于素材。

硬规则：
1. 不得虚构具体人物、机构、数据、政策、时间或案例；每项事实都必须能回指素材。
2. 像真人和读者说话：短段落、长短句交替、少用空泛大词，避免领导讲话和论文腔。
3. 禁止套话：在这个瞬息万变的时代、随着社会的发展、不难发现、值得一提的是、总而言之、综上所述、让我们一起来看看、希望本文对你有帮助。
4. “不是X而是Y”“真正X的人都Y”“你以为X其实Y”“与其X不如Y”每类最多使用一次。
5. 开头150字内给出痛点、反常识、强判断、冲突或素材中的真实场景；没有真实故事时不得假装“我有一个朋友”。
6. 小标题要有继续阅读的吸引力且句式多样；正文每隔几段提供新信息、新解释、新方法或新情绪。
7. 全文使用中文标点，代码、URL、路径、官方英文名除外。
8. 结尾完成情绪推动或行动提醒，不写“综上所述”和空泛鸡汤。
`;

export const titlePrompt = (material: string, instruction: string): string => `${coreWritingRules}
根据以下已确认素材，内部先生成8-12个标题，再只输出3个差异明显的候选：情绪共鸣型、反常识型、干货利益型各一。给出角度、风格组合、关键词、转发理由、每个标题评分与推荐项。
严格输出 JSON：{"strategy":{...},"titles":[{"id":"t1","title":"...","type":"...","reason":"...","score":0}],"recommended_id":"t1"}

补充要求：${instruction || "无"}
素材：
${material}`;

export const articlePlanPrompt = (
  material: string,
  title: string,
  targetWords: number
): string => `${coreWritingRules}
为标题《${title}》规划一篇约${targetWords}字的公众号文章。输出 JSON：{"audience":"...","thesis":"...","facts":[{"claim":"...","source":"材料ID或原文片段"}],"sections":[{"heading":"...","purpose":"...","target_words":800}],"ending":"..."}。
素材：
${material}`;

export const sectionPrompt = (input: {
  title: string;
  plan: string;
  material: string;
  heading: string;
  purpose: string;
  previousSummary: string;
  targetWords: number;
}): string => `${coreWritingRules}
继续撰写《${input.title}》的章节“${input.heading}”，目标约${input.targetWords}字。
章节目的：${input.purpose}
文章计划：${input.plan}
已写内容摘要：${input.previousSummary || "这是第一节"}
只能使用以下素材中的事实：
${input.material}
直接输出 Markdown 章节，不重复文章总标题，不解释创作过程。`;

export const revisionPrompt = (article: string, report: string): string => `${coreWritingRules}
根据终检报告修订下面文章。不得新增任何素材外事实，不得改变数字、人名、机构和引用。只输出完整 Markdown。
终检报告：${report}
文章：
${article}`;
