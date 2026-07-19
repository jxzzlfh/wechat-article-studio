# WeChat Article Pipeline Studio — Codex 执行任务书

- 文档用途：交给 Codex 作为本项目的持续开发指令、任务拆解和验收基线
- 产品基线：`PRD.md` v1.1（2026-07-17）
- 执行基线：v1.0（2026-07-17）
- 当前目标：完成 M1 MVP，并为 M2/M3 保留清晰扩展边界
- 配套进度文件：`开发进度表.md`

---

## 0. Codex 开工指令

每次继续开发本项目时，按以下顺序执行：

1. 阅读 `PRD.md`、本任务书和 `开发进度表.md`。
2. 检查仓库现状、`AGENTS.md`（若存在）、Git 状态、已有测试和未提交改动；用户已有改动不得覆盖。
3. 从进度表中选择“下一步”对应的最小可验收批次，不跨批次同时铺大量半成品。
4. 先写或更新接口、数据迁移和测试，再完成实现；外部付费 API 默认使用 mock/fixture 验证。
5. 完成一批后运行与风险相称的检查，记录实际命令和结果。
6. 同步更新 `开发进度表.md`：状态、百分比、完成日期、证据、风险、下一步。
7. 只有满足本批次 DoD 才能标记“已完成”；代码写完但未验证只能标记“验证中”。

禁止事项：

- 不得把任何 skill 目录里的 `.env`、API Key、Token、AppSecret 或硬编码凭据复制进仓库、日志、fixture、截图或文档。
- 不得直接修改 `C:/Users/lifenghua/.claude/skills/` 下的源 skill；只在本仓库内 vendor、重写或适配。
- 不得把旧脚本当成无条件真相；PRD 和本任务书已明确的修正优先。
- 不得为了“看起来完成”而跳过真实文件落盘、断点重跑、错误恢复、安全校验或 Docker 验证。
- 不得在默认测试中真实推送公众号草稿、真实生成付费图片或消耗 LLM 额度；真实连通测试必须由用户显式触发。

---

## 1. 目标与完成定义

### 1.1 产品目标

把 `lfh-wechat-article` 的命令行/Agent 流水线迁移为单用户网页工作台：

`素材 → 妙笔生花创作 → 封面与正文配图 → 微信排版 → 推送草稿箱`

普通用户只需浏览器操作；技术用户可以查看中间产物、Prompt 和错误详情。系统同时支持分步确认与一键全自动运行。

### 1.2 M1 完成定义

只有同时满足以下条件，M1 才能宣布完成：

- 新服务器可按 README 通过 Docker Compose 启动，数据卷持久化，浏览器可完成首次设密和登录。
- 可新建项目，粘贴文本或上传 `txt/md/docx/pdf`，查看提取后的文本和素材要点。
- 可生成 3 个标题、选定标题、流式生成并编辑长文；文章与生成记录落盘。
- 可自动生成 1 张 `2350x1000` 封面和正文配图计划，支持预设选择、单图失败重试和本地图替换。
- 可执行标点质检、自动推荐 3 个主题、浏览 34 个代表主题并生成微信兼容 HTML。
- 可通过 `https://wechat.lifenghua.cn` 反向代理中转微信 API 请求，完成正文图片换链、封面素材上传和 `draft/add`；失败信息可读。
- 一键全自动与分步模式复用同一组服务，不存在两套业务实现。
- 长任务支持刷新后恢复进度查看；任何步骤可从已落盘产物单独重跑。
- 全部 API 默认受鉴权保护，密钥不向前端回传明文，上传和路径访问经过安全校验。
- 单元、集成、关键 UI 和 Docker smoke test 通过；真实外部服务另有显式 smoke test 入口。

---

## 2. 需求与实现的裁决顺序

发生冲突时按以下优先级裁决：

1. 用户在当前任务中的最新明确指令
2. `PRD.md` 的“已确认决策记录”和“里程碑”
3. 本任务书的冻结决策与验收标准
4. 相关 skill 的实际代码和资产
5. skill 的说明文字、示例命令和旧默认值
6. Codex 的合理实现假设

### 2.1 已冻结的冲突处理

| 议题              | 决策                                                                                                                                                                                                                                                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 后端框架          | M1 固定使用 Fastify，不再保留 Express 二选一。                                                                                                                                                                                                                                 |
| WebP 转 JPEG      | 使用 Node `sharp`；Python 只负责排版，不再引入 Pillow 作为第二条图片链路。                                                                                                                                                                                                     |
| 排版主题数量      | 实际 `themes/` 有 85 个 JSON，当前 `format.py` 的 `GALLERY_THEMES` 实际列出 38 个，虽然注释误写为 34。M1 固定展示前 34 个独特主题，排除末尾 4 个通用模板换色项 `minimal-gold / focus-blue / elegant-green / bold-blue`；M2 开放 85 个全量画廊。不得按旧说明中的“30 个”删资产。 |
| Prompt 编辑       | M1 可查看并留档，不开放手动编辑；M2 开放编辑和换参重生成。                                                                                                                                                                                                                     |
| 6 维/三维高级面板 | M1 提供 AI 智能模式与预设卡片墙；逐维高级微调属于 M2。                                                                                                                                                                                                                         |
| EasyImages        | M1 不依赖图床也能跑通，推送时换微信 CDN；EasyImages 设置和自动上传属于 M2。                                                                                                                                                                                                    |
| 设置页分组        | M1 为 AI 写作、AI 生图、微信公众号、默认偏好 4 组；M2 增加可选图床第 5 组。                                                                                                                                                                                                    |
| 段落级 AI 改写    | 不进 M1；按 PRD 最终里程碑归入 M3 可选增强。                                                                                                                                                                                                                                   |
| EPUB / URL 抓取   | EPUB 不进当前网页一期；URL 抓取进 M3，不得混入 M1。                                                                                                                                                                                                                            |
| 微信调用          | 服务端统一通过用户自建反向代理 `https://wechat.lifenghua.cn` 中转，不直接请求 `https://api.weixin.qq.com`。API 路径、参数和响应仍遵循微信官方契约。                                                                                                                            |
| 微信图片接口      | 正文图片用 `media/uploadimg` 换微信 CDN URL；封面用 `material/add_material` 获取 `thumb_media_id`；最后调用 `draft/add`。                                                                                                                                                      |
| access_token      | 在服务端按过期时间缓存并预留安全余量；同一时刻只允许一次刷新，禁止每张图重复取 token。                                                                                                                                                                                         |
| 长任务接口        | 启动接口返回 `202 + job_id`，SSE 使用独立可重连端点；这是满足“刷新不丢进度”的必要细化。                                                                                                                                                                                        |

---

## 3. 参考资产与迁移边界

### 3.1 参考源

| 能力             | 参考源                                                                       | 使用方式                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 总流程与写作规则 | `C:/Users/lifenghua/.claude/skills/lfh-wechat-article/SKILL.md`              | 抽取规则、决策表和 Prompt；不要复制其中的凭据或本机固定路径。                                                   |
| 火山引擎生图     | `C:/Users/lifenghua/.claude/skills/lfh-image-gen/`                           | 参考 `providers/volcengine.ts` 的 HTTP 结构和模型解析；在 server service 中重写。                               |
| 微信排版         | `C:/Users/lifenghua/.claude/skills/xiaohu-wechat-format/`                    | vendor `format.py`、`zh_punctuation_fix.py`、`themes/*.json`、`templates/*` 和必要配置。                        |
| 微信草稿推送     | `C:/Users/lifenghua/.claude/skills/lfh-post-to-wechat/scripts/wechat-api.ts` | 保留其反向代理 Base URL 设计，参考元数据、图片转换、错误和防重复逻辑；按 PRD 修正正文图片、封面和草稿接口分工。 |

### 3.2 资产迁移规则

- 建立 `server/vendor/PROVENANCE.md`，记录源路径、迁移日期、版本/哈希、许可证和本地改动。
- `xiaohu-wechat-format` README 声明 MIT；vendor 时保留许可证与署名。
- 其他本地 skill 若无明确根许可证，发布公共镜像或公开仓库前必须完成授权核对；本地开发可以先重写逻辑，不直接整包复制。
- vendor 后不得依赖用户机器上的 `C:/Users/.../.claude/skills` 路径；Docker 镜像必须自包含。
- 将主题数量做成自动测试：总主题 JSON = 85，源 `GALLERY_THEMES` 当前 = 38，M1 gallery allowlist = 34；上述 4 个排除项不得进入 M1 allowlist，且 allowlist 全部存在。
- 不复制源 skill 的 `config.json` 实际值；仓库只保留无密钥模板，运行配置来自 SQLite/环境变量。

### 3.3 上线前官方接口复核

反向代理只改变请求入口，不改变微信接口契约。实现与发布前仍应以微信官方文档复核路径、参数和响应：

- Access Token：<https://developers.weixin.qq.com/doc/offiaccount/Basic_Information/Get_access_token.html>
- 新增永久素材：<https://developers.weixin.qq.com/doc/offiaccount/Asset_Management/Adding_Permanent_Assets.html>
- 新增草稿：<https://developers.weixin.qq.com/doc/offiaccount/Draft_Box/Add_draft.html>

运行时所有上述官方路径都拼接到 `WECHAT_API_BASE_URL`；默认值固定为 `https://wechat.lifenghua.cn`。若官方文档与本任务书冲突，先更新 ADR 和测试 fixture，再修改实现。

---

## 4. M1、M2、M3 范围

### 4.1 M1 MVP — 本轮必须交付

- 单用户首次设密、登录、退出、JWT Cookie、全 API 鉴权
- 四组设置与连通性测试：LLM、Seedream、微信、默认偏好
- 项目 CRUD、状态、产物索引、删除确认
- 文本与 `txt/md/docx/pdf` 多文件素材提取、100k 字符总上限、要点清单
- 3 标题 + AI 推荐 + 人工选择；一键模式自动选择；长文分节流式生成与终检
- AI 封面决策、25 预设卡、AI 配图计划、20 预设卡、并发 2-4、单次自动重试
- Prompt 全量落盘并只读查看；本地图上传替换
- 标点质检、AI 推荐 3 主题、34 代表主题按需渲染和缓存、375px 预览、复制 HTML
- 微信官方 API 推送、错误人话化、出口 IP 展示
- 分步模式与一键全自动状态机
- SQLite + 项目文件持久化、任务队列、SSE、刷新重连、失败后单步重跑
- Docker Compose、1Panel 部署说明、备份/升级说明

### 4.2 M2 — M1 后开发

- 85 主题全量画廊
- 6 维封面与三维配图高级手动面板
- 单图 Prompt 编辑、换参重生成
- EasyImages 可选图床与连通测试
- 更完整的断点续跑和移动端体验

### 4.3 M3 — 可选增强

- URL 素材抓取
- 段落级 AI 改写
- DashScope / Google / OpenAI 等多生图 Provider
- 历史文章风格学习
- 多账号、多公众号、多用户

---

## 5. 目标架构

### 5.1 Monorepo

```text
wechat-article-draft-pipeline/
├── server/
│   ├── src/
│   │   ├── app.ts
│   │   ├── index.ts
│   │   ├── config/
│   │   ├── db/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── pipeline/
│   │   ├── prompts/
│   │   ├── jobs/
│   │   └── lib/
│   ├── vendor/xiaohu-wechat-format/
│   ├── tests/
│   └── package.json
├── web/
│   ├── src/
│   │   ├── pages/
│   │   ├── components/
│   │   ├── features/
│   │   ├── api/
│   │   └── stores/
│   └── package.json
├── shared/                  # API schema、事件和枚举，可选 workspace package
├── data/                    # 运行时目录，Git 忽略
├── fixtures/                # 脱敏测试素材与外部 API 响应
├── docs/
├── Dockerfile
├── docker-compose.yml
└── README.md
```

使用 npm/pnpm workspace 均可，但一旦在 P0 选定便固定；不得同时维护多套 lockfile。

### 5.2 服务边界

| 模块           | 责任                                   | 不负责         |
| -------------- | -------------------------------------- | -------------- |
| `material`     | 文件校验、提取文本、规范化、素材要点   | 写文章         |
| `writer`       | 标题、正文、长文续写、质量终检         | 图片和排版     |
| `cover`        | 6 维决策、预设、Prompt                 | 实际 HTTP 生图 |
| `illustration` | 配图计划、三维决策、插入点             | 实际 HTTP 生图 |
| `imagegen`     | Provider 调用、下载、超时、重试        | 内容决策       |
| `formatter`    | 标点副本、Python 子进程、主题缓存      | 微信发布       |
| `wechat`       | token、正文图片换链、封面、草稿        | Markdown 排版  |
| `pipeline`     | 状态机、步骤依赖、自动/分步编排        | 各步骤内部业务 |
| `jobs`         | 单并发队列、事件持久化、取消/重试、SSE | 业务结果生成   |

### 5.3 数据模型最小集合

建议使用迁移工具管理以下表；字段名可调整，但语义不可丢失：

| 表                 | 核心字段                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `app_state`        | schema_version、setup_completed_at                                                                    |
| `auth`             | password_hash、created_at、updated_at                                                                 |
| `settings`         | namespace、encrypted_or_plain_value、is_secret、updated_at                                            |
| `projects`         | id、title、mode、current_step、overall_status、created_at、updated_at、published_at                   |
| `materials`        | id、project_id、kind、original_name、mime、size、text_path、sha256、status、error                     |
| `step_runs`        | id、project_id、step、attempt、status、input_hash、started_at、finished_at、error_code、error_message |
| `artifacts`        | id、project_id、step_run_id、type、relative_path、sha256、metadata_json、created_at                   |
| `illustrations`    | id、project_id、order_index、anchor、type、style、palette、prompt_path、image_path、status            |
| `jobs`             | id、project_id、kind、status、progress、heartbeat_at、created_at、started_at、finished_at、error      |
| `job_events`       | id、job_id、seq、event_type、payload_json、created_at                                                 |
| `publish_attempts` | id、project_id、content_hash、status、media_id、error_code、created_at                                |

SQLite 必须启用 foreign keys；迁移需可重复执行并有回滚/备份说明。

### 5.4 项目产物目录

```text
data/projects/<project-id>/
├── materials/original/
├── materials/extracted/
├── analysis/material-summary.json
├── writing/titles.json
├── writing/article.source.md
├── writing/article.final.md
├── prompts/writer/
├── prompts/images/
├── images/cover/
├── images/illustrations/
├── formatting/article.normalized.md
├── formatting/themes/<theme-id>/article.html
├── formatting/wechat-fragment.html
├── publishing/request.redacted.json
└── logs/step-events.jsonl
```

数据库只保存索引和状态；大文本、图片、HTML、Prompt 必须落文件。所有数据库路径一律保存相对路径，经过统一安全解析，禁止 `..` 越界。

### 5.5 状态机

每一步状态统一为：

`not_started | queued | running | awaiting_user | succeeded | failed | skipped`

主步骤：

`materials → writing → images → formatting → publishing`

规则：

- 分步模式成功后进入 `awaiting_user`，用户确认后才启动下一步。
- 一键模式自动采用 AI 推荐和默认偏好；步骤失败立即停止，不回滚已成功产物。
- 重跑某一步创建新的 `step_run`，旧产物保留并标记 superseded，不原地覆盖审计记录。
- 下游输入 hash 改变时，下游步骤标记 stale，由 UI 明示需要重跑。
- 服务启动时把遗留 `running` job 标记为 `interrupted`/`failed_recoverable`，允许从最近成功步骤继续。

### 5.6 长任务与 SSE

- `POST /api/projects/:id/<action>` 只负责校验并入队，返回 `202 { job_id }`。
- `GET /api/jobs/:jobId` 返回持久化快照。
- `GET /api/jobs/:jobId/events` 返回 SSE，支持 `Last-Event-ID`/最后序号补发。
- SSE 事件至少包含：`id`、`job_id`、`project_id`、`step`、`type`、`progress`、`message`、`payload`、`timestamp`。
- 心跳 15-30 秒；浏览器断开不取消后端任务。
- 单实例同一时间仅运行一个 pipeline job；单篇配图内部可有受控并发。
- 事件和任务状态持久化，刷新页面后从 `jobs` 和 `job_events` 恢复，不依赖内存连接。

---

## 6. API 基线

### 6.1 通用规则

- 所有请求/响应使用 JSON，上传接口使用 multipart；统一错误结构：

```json
{
  "error": {
    "code": "WECHAT_INVALID_IP",
    "message": "当前服务器 IP 未加入公众号白名单",
    "action": "请将 1.2.3.4 添加到公众号后台 IP 白名单",
    "retryable": false,
    "details": {}
  }
}
```

- 使用共享 schema 校验请求、响应、SSE payload 和 LLM 结构化输出。
- 所有项目级资源必须校验 `project_id` 归属和路径边界。
- 密钥字段 GET 只返回 `configured`、`masked_value`、`updated_at`；PUT 中未传或传 mask 不得覆盖原值。

### 6.2 必需端点

```text
POST   /api/auth/setup
POST   /api/auth/login
POST   /api/auth/logout
GET    /api/auth/session

GET    /api/projects
POST   /api/projects
GET    /api/projects/:id
PATCH  /api/projects/:id
DELETE /api/projects/:id

POST   /api/projects/:id/materials
DELETE /api/projects/:id/materials/:materialId
POST   /api/projects/:id/materials/analyze

POST   /api/projects/:id/write/titles
POST   /api/projects/:id/write/article
PATCH  /api/projects/:id/article

POST   /api/projects/:id/cover
POST   /api/projects/:id/illustrations/plan
PATCH  /api/projects/:id/illustrations/plan
POST   /api/projects/:id/illustrations/run
POST   /api/projects/:id/images/:imageId/replace

POST   /api/projects/:id/format
GET    /api/projects/:id/format/preview?theme=<id>
GET    /api/projects/:id/format/themes

POST   /api/projects/:id/publish
POST   /api/projects/:id/run-all

GET    /api/jobs/:jobId
GET    /api/jobs/:jobId/events

GET    /api/settings
PUT    /api/settings
POST   /api/settings/test/llm
POST   /api/settings/test/image
POST   /api/settings/test/wechat
GET    /api/settings/wechat/egress-ip

GET    /assets/:projectId/*
```

M2 再增加 `/api/settings/test/imagehost` 和 Prompt 编辑接口。

---

## 7. 工作包与验收标准

## WP-00 基线、脚手架与质量门禁

任务：

- 初始化 workspace、TypeScript strict、Fastify、React/Vite、Tailwind、shadcn/ui。
- 固定 Node 和包管理器版本，提交唯一 lockfile。
- 配置 lint、format、typecheck、unit、integration、web e2e、Docker smoke 命令。
- 建立 `.env.example`、`.gitignore`、`data/.gitkeep`、测试 fixtures。
- 建立 SQLite 迁移、服务健康检查和结构化日志。
- 建立 ADR：架构、任务/SSE、密钥存储、vendor 策略、微信反向代理中转。

验收：

- 空配置可构建前后端；`/healthz` 返回版本与数据库状态，不泄露配置。
- CI/本地一条命令可执行 lint + typecheck + tests + build。
- 提交仓库秘密扫描结果；`.env` 和 `data/` 不被跟踪。

## WP-01 鉴权、设置、项目与持久化

任务：

- 首次设密只在未初始化时开放，密码使用 Argon2id 或 Node `scrypt` 哈希。
- JWT 放 HttpOnly Cookie；生产环境 Secure、SameSite、Origin/CSRF 防护、登录限速。
- settings 支持密钥遮罩、服务端读取和连通性测试；日志自动脱敏。
- 项目 CRUD、步骤状态、产物索引、删除二次确认。
- 建立单并发 job queue、持久化 event、SSE 重连。

验收：

- 未登录访问业务 API 均为 401；setup 完成后不可再次覆盖密码。
- GET settings 不出现明文；mask 回传不会误覆盖现有密钥。
- 页面刷新可恢复运行中 job 的最新状态和事件；服务重启后任务明确标记可恢复失败。
- 删除项目不允许通过构造路径删除项目根目录之外的文件。

## WP-02 素材输入与分析

任务：

- 支持粘贴文本和多文件 `txt/md/docx/pdf`。
- 扩展名、MIME/magic bytes、单文件大小、文件数和总文本 100k 字符均校验。
- `docx` 使用 mammoth 等库提取；PDF 使用维护中的解析库，处理加密/损坏/空文本 PDF。
- 原件、提取文本、sha256、错误分开落盘；素材摘要输出结构化 JSON。
- 摘要保留核心观点、关键数据、人名、案例、来源材料 ID；用户可标重点。

验收：

- 四种格式 fixture 提取结果可复现；损坏文件只使该材料失败，不拖垮服务。
- 超限、伪扩展名、路径穿越文件名被拒绝且错误可读。
- 写作服务只能读取“已确认”的素材版本。

## WP-03 妙笔生花写作引擎

任务：

- 将 skill 写作规则拆为版本化 Prompt：素材分析、标题、文章规划、分节写作、终检修订。
- 标题阶段内部多候选，输出 3 个不同类型标题、策略、AI 推荐和评分理由。
- 正文按章节生成并续写，维护事实清单和已写摘要，避免长输出截断与段落重复。
- 所有事实必须可回指素材；无素材支持的具体人物、数据、机构、政策不得编造。
- 目标字数可选 3000/5000/8000；5000 为默认，允许合理误差但需明确规则。
- 后端规则检查：禁用套话、对仗句式频次、重复小标题、中文标点、文章结构；必要时最多一次 LLM 修订。
- 保存输入 Prompt、结构化响应、原始分节、拼接稿、终检报告和最终 Markdown。
- 文章支持版本化保存；修改后使 images/formatting/publishing 标记 stale。

验收：

- mock LLM 下标题与分节流程可完全测试；异常 JSON 有修复或可读失败。
- 一键模式自动采用 AI 推荐标题，分步模式停在标题选择。
- 断网/限流/截断可重试当前分节，不重复已完成章节。
- 终检报告可追溯到具体规则，不能静默改写用户事实。

## WP-04 封面与正文配图

任务：

- 把 6 维封面、Font×Rendering 兼容矩阵、25 预设、三维配图和 20 预设实现为版本化数据与 schema，不散落硬编码。
- AI 决策使用结构化输出 + 规则校验/兜底；同文配图统一 Style、Palette 和比例。
- 所有图片在调用 Provider 前先保存独立 Prompt 文件。
- 火山引擎 Seedream 客户端支持模型、Base URL、超时、取消、一次重试、响应 URL 下载和尺寸校验。
- 封面必须 `2350x1000`；正文按类别使用 `1920x1080` 或 `1600x1200`。
- 通用 Prompt 硬约束：简体中文、禁英文、禁真实人脸、具体数据标签、留白和简洁构图。
- 配图计划含 anchor、type、内容要点、顺序；默认并发 2，配置范围 1-4。
- 生成失败重试一次后标记待处理，不阻断其他配图；支持本地图替换。

验收：

- 规则测试覆盖全部预设、枚举、兼容矩阵和自动兜底。
- 每个生成图片都有 Prompt 文件、输入 hash、Provider/模型、尺寸和状态记录。
- Provider mock 覆盖成功、超时、429、无图片、下载失败和重试后失败。
- 实际图片用 `sharp` 验证像素尺寸；不允许仅信任响应参数。

## WP-05 排版引擎

任务：

- vendor 排版所需 Python、模板、85 主题和 MIT 信息；生成 provenance 清单。
- Docker 内安装 Python3 和 `markdown` 等实际依赖；运行时生成安全的无密钥 config。
- 标点修复作用于 `article.normalized.md` 副本，保留用户原稿并返回修复数量。
- Node 用参数数组调用 Python，禁止 shell 字符串拼接；设置超时、输出上限和错误翻译。
- AI 推荐主题输出 1 主 + 2 备选及理由；M1 34 代表主题，其余主题文件仍保留。
- 主题预览按 `article_hash + theme + formatter_version` 缓存。
- 生成 375px 手机预览和纯文章片段 `wechat-fragment.html`；复制按钮复制片段而非整个预览壳。

验收：

- 自动测试确认 85 主题文件、34 allowlist 和每个 JSON 可解析。
- 标点 fixture 保护代码、URL、Markdown 链接不被误改。
- 至少对 34 个主题完成渲染 smoke test；HTML 不含脚本、外部样式依赖或预览控件。
- 关键容器 `intro/important/tip/warning/quote/end` 有 snapshot/结构测试，并遵守使用上限。

## WP-06 微信草稿箱推送

任务：

- 所有微信请求统一以 `WECHAT_API_BASE_URL=https://wechat.lifenghua.cn` 为默认入口，不得在运行时代码中直接请求 `https://api.weixin.qq.com`。
- 反向代理仅替换协议与主机名，后续路径和查询参数保持微信官方格式，例如 `<base>/cgi-bin/token`、`<base>/cgi-bin/media/uploadimg`、`<base>/cgi-bin/material/add_material`、`<base>/cgi-bin/draft/add`。
- Base URL 由服务端环境变量配置并提供上述默认值，不放入普通用户设置页；测试环境必须可注入本地 mock URL。禁止关闭 TLS 证书校验。
- access_token 缓存、过期余量、并发刷新锁；错误日志不得含 AppSecret/token。
- 扫描 HTML 图片：微信 CDN 图跳过；其余本地/允许的远程图上传 `media/uploadimg` 并替换 URL。
- WebP 统一用 `sharp` 转 JPEG；限制下载大小、超时和允许协议，防 SSRF/内网访问。
- 封面用 `material/add_material` 获取 `thumb_media_id`；提交 `draft/add`，`article_type=news`。
- 校验标题 ≤64 字、摘要 ≤120 字、作者和评论开关；表单可修改。
- 以 project/version/content hash 做幂等防重复；用户显式确认才可强制再次推送。
- 错误映射至少覆盖 40164、40001/token、封面/正文图失败、权限不足和超时。
- 设置页微信测试获取 token 并展示服务器出口 IP，但不创建草稿。

验收：

- 用可注入 Base URL 的 mock server 验证端点顺序、请求体、图片 URL 替换、token 复用和错误映射；另验证默认 Base URL 为 `https://wechat.lifenghua.cn`，且代码中没有运行时直连官方域名。
- 失败时保存脱敏 attempt；成功保存 `media_id` 和时间，不保存 access_token。
- 真实 smoke test 为手动命令/按钮，明确二次确认并只创建测试草稿。

## WP-07 前端工作台

任务：

- 中文界面，桌面端主体验；移动端至少可登录、查看项目、任务进度和文章/排版预览。
- 页面：首次设置/登录、项目列表、项目详情五步流、素材、创作、配图、排版、推送、设置。
- 项目详情使用“顶部步骤 + 左操作 + 右预览”；显示当前、已完成、失败、已过期状态。
- 长任务显示阶段、百分比、当前动作、耗时和可读日志；刷新后自动重连。
- 编辑器支持 Markdown 编辑/预览和保存版本；M1 不做段落级 AI 改写。
- 预设卡有中文名称、用途和示意；M1 可使用静态低成本示意资产，不为每张卡实时生图。
- 错误页面同时说明“发生了什么、如何处理、能否重试”。
- 基本无障碍：键盘操作、可见焦点、表单标签、色彩对比、非颜色状态提示。

验收：

- 关键流程 e2e：首次设置→新建项目→素材→标题选择→模拟正文→模拟图片→排版→模拟推送。
- 375px、桌面 Chrome/Edge/Safari 兼容范围完成检查；无横向爆版的核心操作。
- Cookie 过期、网络断开、SSE 重连、失败重试均有 UI 状态。

## WP-08 一键全自动、部署与发布门禁

任务：

- `run-all` 仅编排 WP-02 至 WP-06 的同一服务；不复制业务代码。
- 生成结束报告：步骤耗时、选择结果、产物、失败/待处理项、草稿结果。
- Docker 单容器包含 Node、前端静态产物、Python 排版依赖和字体；非 root 运行。
- Compose 暴露 6688，挂载 `/app/data`，设置 healthcheck、restart policy 和资源说明。
- README 覆盖 1Panel 导入、首次设置、反代 HTTPS、微信 IP 白名单、备份、升级、回滚和排错。
- 性能基准记录每阶段耗时；目标 5000 字 + 1 封面 + 4 配图 ≤8 分钟，外部服务耗时需单列。

验收：

- 全新目录 `docker compose up` 后可用；重建容器后项目、设置和产物仍在。
- kill/restart 场景不会把 job 永久留在 running；用户可从最近成功步骤继续。
- 使用 mock 外部服务跑通完整自动流水线；再由用户决定是否做真实服务验收。
- 完成备份恢复演练和升级前数据库备份验证。

---

## 8. 测试矩阵

| 层级         | 必测内容                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------- |
| 单元         | 规则矩阵、预设展开、路径安全、密钥遮罩、错误映射、摘要截断、状态机、Prompt 构建           |
| 集成         | SQLite 迁移、文件落盘、job/event、LLM mock、Seedream mock、Python formatter、微信 mock    |
| 契约         | LLM JSON schema、SSE schema、外部 API fixture、错误响应结构                               |
| UI 组件      | 五步状态、配置表单、标题选择、进度、错误恢复、主题预览                                    |
| E2E          | 分步主流程、一键主流程、刷新重连、失败后重试、文章修改导致下游 stale                      |
| 安全         | 鉴权绕过、setup 重放、登录限速、CSRF/Origin、上传伪造、zip/path traversal、SSRF、日志泄密 |
| Docker       | build、healthcheck、Python 调用、字体、volume 持久化、非 root 权限、重启恢复              |
| 手工真实验收 | LLM、Seedream、微信 token、测试草稿；全部需用户显式触发并记录费用/副作用                  |

发布前最低命令集合应由 P0 固化为 package scripts，至少包含：

```text
lint
typecheck
test
test:integration
test:e2e
build
docker:smoke
```

---

## 9. 安全与隐私底线

- 密钥只在服务端使用；API 响应、SSE、日志、错误堆栈和测试快照均需脱敏。
- 密码只存强哈希。若 M1 暂不做 settings 字段加密，必须限制数据库/volume 文件权限，并在 ADR 记录威胁模型；不得宣称“加密存储”。
- Cookie 必须 HttpOnly；生产反代 HTTPS 时启用 Secure。所有状态修改接口检查 Origin/CSRF。
- 上传目录、产物目录、静态资源服务使用统一安全路径解析器。
- 文件解析放在有限大小、超时和错误隔离边界内；不执行上传内容。
- 远程图片下载拒绝 `file:`、私网/回环/链路本地地址和重定向到私网，限制大小、类型和超时。
- Python 子进程不使用 shell，输入/输出只允许项目目录和 vendor 目录。
- 删除项目和清理缓存必须验证真实绝对路径仍在 `data/projects` 下。
- README 明示：应用为单用户系统，不应直接裸露 HTTP 到公网，应经 1Panel HTTPS 反代。

---

## 10. 可观测性与错误规范

- 每个请求有 `request_id`，每个长任务有 `job_id`，每次步骤运行有 `step_run_id`。
- 日志使用结构化 JSON；生产默认不记录完整 Prompt/正文，只记录文件路径、hash、长度和状态。
- 错误码使用稳定前缀：`AUTH_*`、`UPLOAD_*`、`MATERIAL_*`、`LLM_*`、`IMAGE_*`、`FORMAT_*`、`WECHAT_*`、`PIPELINE_*`。
- 对用户显示中文人话，对开发日志保留脱敏后的 provider code 和 request id。
- 每个 step 记录耗时、重试次数、输入/输出 hash；为 8 分钟性能目标提供证据。

---

## 11. 每批交付格式

Codex 完成一个工作批次时，交付说明必须包含：

1. 结果：完成了什么，用户现在能做什么。
2. 主要文件：新增/修改的关键路径。
3. 验证：实际运行的命令及通过/失败结果。
4. 未完成：明确留待哪个 WP，不使用含糊的“后续优化”。
5. 风险：外部 API、迁移、兼容、安全或许可证风险。
6. 进度更新：已同步 `开发进度表.md` 的具体行。

如果遇到 PRD 未覆盖且会实质改变产品的选择，先记录为 ADR 提案并向用户确认；普通实现细节由 Codex 按本任务书自主决定。

---

## 12. M1 推荐实施顺序

```text
WP-00 脚手架/门禁
  ↓
WP-01 鉴权/设置/项目/job/SSE
  ↓
WP-02 素材
  ↓
WP-03 写作
  ↓
WP-04 配图 ─────┐
  ↓             │
WP-05 排版      │
  ↓             │
WP-06 微信推送  │
  └──────┬──────┘
         ↓
WP-07 前端全流程收口
         ↓
WP-08 一键编排/Docker/1Panel/发布验收
```

前端不必等所有后端完成才开始：WP-01 起即可按共享 schema 构建页面，但每个页面必须在对应后端 WP 完成后做一次真实集成收口。
