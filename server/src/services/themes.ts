export const FORMATTER_VERSION = "xiaohu-b0ce3a31";

export const m1Themes = [
  "data-report",
  "interview",
  "notion-doc",
  "glass-light",
  "kami-ink",
  "claude-scroll",
  "swiss-grid",
  "pastel-dream",
  "brutalism-raw",
  "blueprint",
  "academic-paper",
  "industrial",
  "magazine-serif",
  "hero-purple",
  "dark-ocean",
  "timeline-green",
  "zen-minimal",
  "warm-card",
  "apple-gradient",
  "cyber-neon",
  "newspaper",
  "magazine",
  "ink",
  "coffee-house",
  "bytedance",
  "github",
  "sspai",
  "midnight",
  "terracotta",
  "mint-fresh",
  "sports",
  "bauhaus",
  "chinese",
  "wechat-native"
] as const;

export const excludedGalleryThemes = [
  "minimal-gold",
  "focus-blue",
  "elegant-green",
  "bold-blue"
] as const;

const names: Record<string, string> = {
  "data-report": "数据简报",
  interview: "圆桌访谈",
  "notion-doc": "极简文档",
  "glass-light": "琉璃",
  "kami-ink": "纸墨",
  "claude-scroll": "卷轴",
  "swiss-grid": "瑞士网格",
  "pastel-dream": "粉彩梦境",
  "brutalism-raw": "粗野主义",
  blueprint: "技术蓝图",
  "academic-paper": "学术论文",
  industrial: "工业风",
  "magazine-serif": "衬线杂志",
  "hero-purple": "靛紫视觉",
  "dark-ocean": "深海暗色",
  "timeline-green": "绿色时间线",
  "zen-minimal": "禅意极简",
  "warm-card": "暖色卡片",
  "apple-gradient": "苹果渐变",
  "cyber-neon": "赛博霓虹",
  newspaper: "严肃报纸",
  magazine: "现代杂志",
  ink: "极简墨韵",
  "coffee-house": "咖啡书房",
  bytedance: "科技商务",
  github: "开发者文档",
  sspai: "数码精选",
  midnight: "赛博暗夜",
  terracotta: "赤陶长文",
  "mint-fresh": "薄荷清新",
  sports: "运动活力",
  bauhaus: "包豪斯",
  chinese: "中国风",
  "wechat-native": "微信原生"
};

export function themeCatalog(): Array<{ id: string; name: string }> {
  return m1Themes.map((id) => ({ id, name: names[id] ?? id }));
}

export function recommendThemes(article: string): Array<{ id: string; reason: string }> {
  let primary = "terracotta";
  let reason = "知识分享与经验总结，使用温暖且易读的长文样式";
  if (/```|命令行|API|编程|代码/.test(article))
    [primary, reason] = ["github", "包含代码或技术实操，优先保证代码块可读性"];
  else if (/数据|报告|行业|同比|增长率|指标/.test(article))
    [primary, reason] = ["data-report", "数据和指标较多，使用数据简报层级"];
  else if (/访谈|对话|问：|答：|Q&A/.test(article))
    [primary, reason] = ["interview", "正文以对话或访谈为主"];
  else if (/新闻|深度报道|政策|社会评论/.test(article))
    [primary, reason] = ["newspaper", "偏严肃分析，使用报纸式排版"];
  else if (/AI|科技|产品|系统|架构/.test(article))
    [primary, reason] = ["bytedance", "科技与产品主题，采用清晰的科技商务样式"];
  else if (/情感|治愈|成长|人生/.test(article))
    [primary, reason] = ["mint-fresh", "情感与成长主题，采用柔和清新的阅读氛围"];
  const backups =
    primary === "terracotta" ? ["magazine", "wechat-native"] : ["terracotta", "magazine"];
  return [
    { id: primary, reason },
    { id: backups[0]!, reason: "备选：强调长文阅读节奏" },
    { id: backups[1]!, reason: "备选：强调现代杂志层级" }
  ];
}
