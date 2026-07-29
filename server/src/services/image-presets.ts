export const IMAGE_RULES_VERSION = "lfh-image-rules-v1";

export const coverPresets = [
  ["blueprint", "技术蓝图", "cool", "digital"],
  ["chalkboard", "黑板讲解", "dark", "chalk"],
  ["elegant", "商务雅致", "elegant", "hand-drawn"],
  ["warm", "温暖叙事", "warm", "hand-drawn"],
  ["minimal", "极简留白", "mono", "flat-vector"],
  ["notion", "知识文档", "mono", "digital"],
  ["cinematic", "电影海报", "duotone", "screen-print"],
  ["nature", "自然大地", "earth", "hand-drawn"],
  ["retro", "复古科技", "retro", "digital"],
  ["dark-atmospheric", "暗黑氛围", "dark", "digital"],
  ["editorial-infographic", "社论信息图", "cool", "digital"],
  ["fantasy-animation", "幻想动画", "pastel", "painterly"],
  ["flat-doodle", "扁平涂鸦", "pastel", "flat-vector"],
  ["intuition-machine", "直觉机器", "retro", "digital"],
  ["pixel-art", "像素艺术", "vivid", "pixel"],
  ["playful", "趣味可爱", "pastel", "hand-drawn"],
  ["sketch-notes", "手绘笔记", "warm", "hand-drawn"],
  ["vector-illustration", "矢量插画", "retro", "flat-vector"],
  ["vintage", "复古手绘", "retro", "hand-drawn"],
  ["warm-flat", "温暖扁平", "warm", "flat-vector"],
  ["hand-drawn-edu", "手绘教育", "macaron", "hand-drawn"],
  ["watercolor", "自然水彩", "earth", "painterly"],
  ["poster-art", "观点海报", "retro", "screen-print"],
  ["mondo", "单色丝印", "mono", "screen-print"],
  ["art-deco", "装饰艺术", "elegant", "screen-print"]
].map(([id, name, palette, rendering]) => ({ id, name, palette, rendering }));

export const illustrationPresets = [
  ["hand-drawn-edu", "手绘教育", "infographic", "sketch-notes", "macaron"],
  ["hand-drawn-edu-flow", "手绘流程", "flowchart", "sketch-notes", "macaron"],
  ["hand-drawn-edu-compare", "手绘对比", "comparison", "sketch-notes", "macaron"],
  ["ink-notes-compare", "墨线对比", "comparison", "ink-notes", "mono-ink"],
  ["ink-notes-flow", "墨线流程", "flowchart", "ink-notes", "mono-ink"],
  ["ink-notes-framework", "墨线框架", "framework", "ink-notes", "mono-ink"],
  ["tech-explainer", "技术讲解", "infographic", "blueprint", ""],
  ["system-design", "系统设计", "framework", "blueprint", ""],
  ["knowledge-base", "知识讲解", "infographic", "vector-illustration", ""],
  ["edu-visual", "知识总结", "infographic", "vector-illustration", "macaron"],
  ["warm-knowledge", "温暖知识", "infographic", "vector-illustration", "warm"],
  ["saas-guide", "产品指南", "infographic", "notion", ""],
  ["tutorial", "步骤教程", "flowchart", "vector-illustration", ""],
  ["versus", "左右对比", "comparison", "vector-illustration", ""],
  ["storytelling", "故事场景", "scene", "warm", ""],
  ["lifestyle", "生活水彩", "scene", "watercolor", ""],
  ["opinion-piece", "观点社论", "scene", "screen-print", ""],
  ["cinematic", "戏剧叙事", "scene", "screen-print", ""],
  ["history", "历史时间线", "timeline", "elegant", ""],
  ["data-report", "数据报告", "infographic", "editorial", ""]
].map(([id, name, type, style, palette]) => ({ id, name, type, style, palette: palette || null }));

export const fontRenderingCompatibility: Record<string, string[]> = {
  clean: ["flat-vector", "digital", "pixel", "screen-print"],
  handwritten: ["flat-vector", "hand-drawn", "painterly", "digital", "chalk"],
  serif: ["flat-vector", "painterly", "digital", "screen-print"],
  display: ["flat-vector", "hand-drawn", "painterly", "digital", "pixel", "chalk", "screen-print"]
};

export const imagePromptHardRules = `画面中的可见文字仅使用简体中文，不出现英文、随机字母、网址或水印；人物只使用简化剪影或符号，不出现真实人脸；使用文章中的真实数据和术语；构图简洁，保留充足留白。`;
