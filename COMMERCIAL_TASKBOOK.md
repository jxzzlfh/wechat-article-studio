# 公众号创作工作台 — 商业化模块 Claude Code 执行任务书

- 文档用途：交给 Claude Code 作为商业化模块的持续开发指令、任务拆解和验收基线
- 产品基线：`PRD-COMMERCIAL.md` v1.0（2026-07-19）
- 执行基线：v1.0（2026-07-19）
- 前置条件：M1 MVP 已完成（`开发进度表.md` 100%）
- 当前目标：完成 CM-1 ~ CM-3（离线 License + 功能门控 + 代理层前置 + 验收打包）
- 配套进度文件：`商业化进度表.md`（首批任务完成时由 Claude Code 创建）

---

## 0. Claude Code 开工指令

每次继续开发商业化模块时，按以下顺序执行：

1. 阅读 `PRD-COMMERCIAL.md`、本任务书和 `商业化进度表.md`（若已存在）。
2. 快速阅读 `PRD.md` 和 `CODEX_EXECUTION_TASKBOOK.md` 了解项目全貌，不修改 M1 已有功能。
3. 检查仓库现状、Git 状态、已有测试和未提交改动；用户已有改动不得覆盖。
4. 从本任务书的进度表中选择"下一步"对应的最小可验收批次。
5. 先写测试，再完成实现；确保新增代码不破坏 M1 既有测试。
6. 完成一批后运行 `npm run verify` 确认全部通过。
7. 同步更新 `商业化进度表.md`。

禁止事项：

- 不得修改 M1 已有的业务逻辑（写作、配图、排版、推送的核心流程）。
- 不得将 Ed25519 私钥、示例 license key 的实际签名、用户凭据写入仓库。
- 不得引入新的 npm 外部依赖——Ed25519 使用 Node.js `crypto` 原生 API。
- 不得修改现有 API 的请求/响应结构——门控是**新增行为**（402/403），不改变 200 响应格式。
- 门控**仅限制新操作**——已有项目、已生成的图片/排版产物在降级后仍可查看。

---

## 1. 目标与完成定义

### 1.1 商业化模块目标

在 M1 MVP 基础上增加 License 授权与功能门控：

- Free 层用户可走完基本全流程（分步模式 + 基础主题/预设 + 微信推送）
- Pro 层用户解锁一键全自动、全部主题/预设、Prompt 归档、素材分析
- 开发者可用 CLI 工具签发 license key，用户在设置页激活

### 1.2 完成定义

只有同时满足以下条件，商业化模块才宣布完成：

- `scripts/gen-license.ts` 可用 Ed25519 私钥签发 license key，输出可粘贴的字符串。
- 设置页有 License 管理入口，可输入 license key 激活为 Pro，状态持久化。
- Free 层下：项目上限 3 个、一键全自动被 402 拦截、主题/预设列表仅返回 Free 子集。
- Pro 层下：所有功能无限制。
- 无 license 等同 Free 层——老用户升级后自动 Free，无需任何操作。
- 降级后已有项目/产物保留，仅限制新操作。
- M1 既有测试全部通过，商业化新增测试覆盖签发、验证、门控、升降级。
- 推送请求携带 `X-License-Id` header。

---

## 2. 需求与实现的裁决顺序

发生冲突时按以下优先级裁决：

1. 用户在当前任务中的最新明确指令
2. `PRD-COMMERCIAL.md` 的已冻结决策
3. 本任务书的验收标准
4. `PRD.md` 的已确认决策（M1 范围）
5. Claude Code 的合理实现假设

### 2.1 已冻结的决策

| 决策点               | 结论                                                                     |
| -------------------- | ------------------------------------------------------------------------ |
| 签名算法             | Ed25519，使用 `crypto.sign` / `crypto.verify`，不引入外部包              |
| License key 格式     | `base64url(JSON).base64url(signature)`                                   |
| 门控实现             | 服务层内联检查，不做路由中间件                                           |
| Free 主题 ID         | 从 `m1Themes` 中选 5 个：`zen-minimal`, `ink`, `wechat-native`, `notion-doc`, `newspaper` |
| Free 封面预设 ID     | 从 `coverPresets` 中选 5 个：`blueprint`, `elegant`, `cinematic`, `minimal`, `warm` |
| Free 插图预设 ID     | 从 `illustrationPresets` 中选 5 个：`hand-drawn-edu`, `storytelling`, `tech-explainer`, `ink-notes-flow`, `knowledge-base` |
| DB migration         | v2，只新增 `licenses` 表，不修改 v1 表                                   |
| 未激活 = Free        | 无 license 记录时 `current()` 返回 Free 层默认值                         |
| 402 vs 403           | 层级不足用 402（需付费升级）；Pro 层但预设不合法用 403（参数错误）       |
| 公钥存放位置         | `server/src/lib/license-public-key.ts` 导出 PEM 字符串常量              |

---

## 3. 实现规范

### 3.1 Ed25519 密钥对

密钥对生成（开发者本机执行一次，不进仓库）：

```bash
openssl genpkey -algorithm Ed25519 -out license.private.pem
openssl pkey -in license.private.pem -pubout -out license.public.pem
```

- 私钥：`license.private.pem`，存开发者本机，`.gitignore` 排除 `*.private.pem`
- 公钥：内容嵌入 `server/src/lib/license-public-key.ts`
- 测试用密钥对：fixtures 中生成一对专用于测试，不用于生产

### 3.2 License Key 编解码

```
license_key = base64url(payload_json) + "." + base64url(signature_bytes)
```

签名对象：payload_json 的 UTF-8 字节（签名前不做规范化——payload 由签发工具生成，字段顺序固定）。

Payload 结构：

```typescript
interface LicensePayload {
  id: string;               // "lic_" + 16 hex chars
  email: string;
  tier: "pro";              // Free 层没有 license，无需编码
  features: string[];       // ["run-all", "all-themes", "all-presets", "prompts-view", "material-analysis"]
  max_projects: number;     // -1 = 无限
  issued_at: string;        // ISO 8601
  expires_at: string | null;
  version_constraint?: string; // semver range，可选
}
```

### 3.3 License 验证流程

```
输入 license_key
  ↓
split(".") → [payload_b64, sig_b64]
  ↓
base64url decode → payload_bytes, sig_bytes
  ↓
crypto.verify("Ed25519", payload_bytes, public_key, sig_bytes)
  ↓ 失败 → 返回错误 "无效的 License Key"
JSON.parse(payload_bytes) → LicensePayload
  ↓
检查 expires_at（null = 永不过期）
  ↓ 过期 → 返回错误 "License 已过期"
检查 version_constraint vs 当前 app version
  ↓ 不匹配 → 返回错误 "License 不适用于当前版本"
存入 DB + 更新内存缓存
  ↓
返回 LicenseInfo
```

### 3.4 Feature Gate 常量

```typescript
// Free 层开放的资产 ID
const FREE_THEME_IDS = ["zen-minimal", "ink", "wechat-native", "notion-doc", "newspaper"] as const;
const FREE_COVER_PRESET_IDS = ["blueprint", "elegant", "cinematic", "minimal", "warm"] as const;
const FREE_ILLUSTRATION_PRESET_IDS = ["hand-drawn-edu", "storytelling", "tech-explainer", "ink-notes-flow", "knowledge-base"] as const;

// Pro feature 标识
const PRO_FEATURES = ["run-all", "all-themes", "all-presets", "prompts-view", "material-analysis"] as const;

// Free 层限制
const FREE_MAX_PROJECTS = 3;
```

### 3.5 LicenseService 接口

```typescript
class LicenseService {
  // 从 DB 加载 license 到内存（app 启动时调用）
  load(): void;

  // 激活 license key → 验签、解析、存 DB、更新内存
  activate(licenseKey: string): LicenseInfo;

  // 注销当前 license → 回退 Free
  deactivate(): void;

  // 当前 license 状态（内存读取，零延迟）
  current(): LicenseInfo;

  // 功能检查快捷方法
  hasFeature(feature: string): boolean;
  canCreateProject(currentCount: number): boolean;
  allowedThemeIds(): string[];
  allowedCoverPresetIds(): string[];
  allowedIllustrationPresetIds(): string[];
  tier(): "free" | "pro";
  licenseId(): string; // 用于 X-License-Id header，Free 返回 "free"
}
```

### 3.6 402 错误响应格式

复用现有 `AppError` 体系，新增 `LICENSE_*` 错误码前缀：

```json
{
  "error": {
    "code": "LICENSE_UPGRADE_REQUIRED",
    "message": "一键全自动需要 Pro 授权",
    "action": "请在设置页输入 License Key 激活 Pro 版本",
    "retryable": false,
    "details": {
      "required_feature": "run-all",
      "current_tier": "free"
    }
  }
}
```

HTTP 状态码 402（Payment Required）。

---

## 4. 工作包与验收标准

### CM-00 密钥基础设施与签发工具

任务：

- 生成测试用 Ed25519 密钥对，存入 `server/tests/fixtures/license/`（仅用于测试）。
- 创建 `server/src/lib/license-public-key.ts`，导出公钥 PEM 常量（测试时可被替换）。
- 创建 `scripts/gen-license.ts` CLI 工具，接受命令行参数，输出 license key 字符串。
- 在 `.gitignore` 添加 `*.private.pem` 排除规则。

验收：

- `npx tsx scripts/gen-license.ts --help` 输出用法。
- 使用测试私钥生成的 license key 可被对应公钥验签。
- 生成的 key 是有效的 `base64url.base64url` 格式，可被 JSON.parse 解码 payload。

### CM-01 License 验证服务与数据库

任务：

- 在 `server/src/db/migrations.ts` 增加 migration v2，新增 `licenses` 表：

```sql
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  license_key TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL DEFAULT 'free',
  features_json TEXT NOT NULL DEFAULT '[]',
  max_projects INTEGER NOT NULL DEFAULT 3,
  email TEXT,
  issued_at TEXT,
  expires_at TEXT,
  version_constraint TEXT,
  activated_at TEXT NOT NULL,
  deactivated_at TEXT
);
```

- 创建 `server/src/services/license.ts`，实现 `LicenseService`。
- 在 `buildApp` 中实例化 `LicenseService` 并调用 `load()`。
- 公钥默认从 `license-public-key.ts` 读取，测试中通过参数注入测试公钥。

验收：

- Migration v2 可在 v1 基础上无损执行，且可重复执行。
- `activate()` 用合法 key 返回 `LicenseInfo { tier: "pro", valid: true }`。
- `activate()` 用篡改的 key 抛出 `LICENSE_INVALID` 错误。
- `activate()` 用过期 key 抛出 `LICENSE_EXPIRED` 错误。
- `deactivate()` 后 `current()` 返回 Free 层。
- App 重启后从 DB 自动恢复上次激活的 license。
- 无 license 记录时 `current()` 返回 Free 层默认值。

### CM-02 License API 端点

任务：

- 在 `server/src/app.ts` 新增以下端点（需鉴权）：

```
POST   /api/license/activate     # body: { key: string }
DELETE /api/license               # 注销 license
GET    /api/license               # 返回当前 license 状态（不含完整 key）
```

- `GET /api/license` 返回格式：

```json
{
  "tier": "pro",
  "features": ["run-all", "all-themes", ...],
  "max_projects": -1,
  "email_masked": "u***@example.com",
  "activated_at": "2026-07-20T...",
  "expires_at": null,
  "valid": true
}
```

Free 层返回：

```json
{
  "tier": "free",
  "features": [],
  "max_projects": 3,
  "email_masked": null,
  "activated_at": null,
  "expires_at": null,
  "valid": true
}
```

- `POST /api/license/activate` 验证失败返回 400 + `LICENSE_INVALID` / `LICENSE_EXPIRED`。
- 激活成功返回 200 + license info。
- `DELETE /api/license` 返回 200 + Free 层 info。

验收：

- 集成测试覆盖激活、注销、重复激活、无效 key、过期 key、未登录 401。
- GET 不返回完整 license key 明文。
- 响应格式稳定，前端可直接消费。

### CM-03 功能门控实施

任务：

- 在以下服务中增加 license 检查（调用 `LicenseService` 方法）：

| 门控点                                     | 检查                                           | 错误码                          |
| ------------------------------------------ | ---------------------------------------------- | ------------------------------- |
| `ProjectService.create()`                  | `canCreateProject(currentCount)`               | `LICENSE_PROJECT_LIMIT`         |
| `POST /api/projects/:id/run-all`           | `hasFeature("run-all")`                        | `LICENSE_UPGRADE_REQUIRED`      |
| `MaterialService.analyze()`               | `hasFeature("material-analysis")`              | `LICENSE_UPGRADE_REQUIRED`      |
| `GET /api/projects/:id/prompts`            | `hasFeature("prompts-view")`                   | `LICENSE_UPGRADE_REQUIRED`      |
| `ThemeService.getThemeCatalog()`           | 按 `allowedThemeIds()` 过滤返回列表，受限主题标记 `locked: true` | 不报错，返回标记后列表         |
| `ImagePresets.getCoverPresets()`           | 按 `allowedCoverPresetIds()` 过滤，受限预设标记 `locked: true`   | 不报错，返回标记后列表         |
| `ImagePresets.getIllustrationPresets()`    | 按 `allowedIllustrationPresetIds()` 过滤，同上 | 不报错，返回标记后列表         |
| `POST /api/projects/:id/cover`             | 校验 preset ID 在允许列表中                    | `LICENSE_PRESET_LOCKED`         |
| `POST /api/projects/:id/illustrations/plan`| 校验 preset ID 在允许列表中                    | `LICENSE_PRESET_LOCKED`         |
| `POST /api/projects/:id/format`            | 校验 theme ID 在允许列表中                     | `LICENSE_THEME_LOCKED`          |

- 预设/主题列表 API 返回全量数据但增加 `locked: boolean` 字段：

```json
{
  "id": "blueprint",
  "name": "技术蓝图",
  "locked": false
}
```

Pro 层所有项的 `locked` 均为 `false`。

- 不修改现有 API 的 200 响应结构——`locked` 是新增字段，向后兼容。

验收：

- Free 层创建第 4 个项目被 402 拦截。
- Free 层调用 `run-all` 被 402 拦截。
- Free 层调用 `materials/analyze` 被 402 拦截。
- Free 层查看 prompts 被 402 拦截。
- Free 层提交 locked 的 preset/theme 被 403 拦截。
- Free 层获取主题列表返回 34 个，其中 29 个 `locked: true`，5 个 `locked: false`。
- Free 层获取封面预设列表返回 25 个，其中 20 个 `locked: true`，5 个 `locked: false`。
- Pro 层所有门控点均通过，`locked` 全为 `false`。
- M1 原有测试全部通过（无 license 时走 Free 层，现有测试不依赖 Pro 功能）。

### CM-04 设置页 License UI

任务：

- 在设置页顶部新增"授权管理"分组（位于 AI 写作模型之前）：
  - 当前层级显示："Free 版" 或 "Pro 版"（Pro 显示为强调色）
  - License Key 输入框 + "激活"按钮
  - 已激活时显示：tier、脱敏邮箱、激活时间、过期时间
  - "注销 License"按钮（二次确认弹窗）
  - Free vs Pro 简洁对比表
  - "获取 License"外部链接（URL 可配置，暂时指向空占位）

- 在被门控的功能 UI 上添加 Pro 标识与锁定状态：
  - 一键全自动按钮：Free 层灰显 + "Pro" 标签，点击弹出升级提示
  - 主题画廊：`locked` 主题显示半透明 + 锁标识，点击弹出升级提示
  - 封面/插图预设卡片：`locked` 预设显示半透明 + 锁标识，点击弹出升级提示
  - 项目新建按钮：达到上限时变为升级提示
  - Prompt 归档 tab：显示 "Pro" 标签
  - 素材分析按钮：Free 层灰显 + "Pro" 标签

- Pro 升级提示弹窗统一为一个组件 `ProUpgradeDialog`：
  - 标题："升级到 Pro 版"
  - 说明当前被限制的功能
  - "去设置页激活" 按钮跳转设置页 License 区域
  - "了解更多" 按钮跳转外部链接

验收：

- 设置页 License 区域可见，输入合法 key 激活后立即显示 Pro 状态。
- 注销后回退 Free，所有 Pro 标识消失。
- 所有门控功能的 UI 均有对应的 Free/Pro 状态表现。
- Pro 用户看不到任何锁定标识。
- 弹窗和提示文案使用中文，可读友好。

### CM-05 推送请求 License Header

任务：

- 在 `WeChatService` 的请求方法中，所有发往 `WECHAT_API_BASE_URL` 的请求增加 header：

```
X-License-Id: <license_id 或 "free">
```

- 代理层不校验，仅透传。但日志中记录该 header 值。

验收：

- 微信推送的 mock 测试中验证请求包含 `X-License-Id` header。
- Free 层请求 header 值为 `"free"`。
- Pro 层请求 header 值为 license payload 的 `id` 字段。

### CM-06 测试、文档与发布验收

任务：

- 确保 `npm run verify` 全部通过（含 M1 既有测试 + 商业化新增测试）。
- 新增测试覆盖：
  - 单元测试：license key 编解码、签名验证、过期检查、feature gate 逻辑、Free/Pro 资产过滤
  - 集成测试：activate API、deactivate API、门控 402/403、升降级全流程
  - E2E 测试：设置页 License 激活、Pro 功能解锁、Free 功能限制

- 更新 `README.md`：
  - 新增"商业化授权"章节，说明 Free/Pro 区别
  - 新增 license key 签发说明（面向开发者）
  - 新增用户激活说明

- 更新 Docker 镜像版本为 `0.2.0`（从 `0.1.0` 升级，标识商业化版本）。

- 创建 `商业化进度表.md`，格式参考 `开发进度表.md`。

验收：

- `npm run verify` 全部通过。
- `npm run docker:smoke` 通过（含 license 功能）。
- Free 用户完整流程：新建项目 → 素材 → 创作 → 封面（基础预设）→ 排版（基础主题）→ 推送。
- Pro 用户完整流程：一键全自动 + 全部预设/主题。
- 升级/降级不丢数据。

---

## 5. 工作包依赖关系

```
CM-00 密钥基础设施
  ↓
CM-01 License 验证服务 + DB
  ↓
CM-02 License API
  ↓
CM-03 功能门控 ───────┐
  ↓                   │
CM-04 设置页 UI       │
  ↓                   │
CM-05 代理层 Header   │
  └──────┬────────────┘
         ↓
CM-06 测试/文档/发布
```

CM-03 和 CM-04 可部分并行（后端门控完成后前端才能集成），CM-05 独立。

---

## 6. 测试矩阵

| 层级     | 必测内容                                                                       |
| -------- | ------------------------------------------------------------------------------ |
| 单元     | Ed25519 签发/验签、payload 编解码、过期检查、版本约束、feature set、资产过滤    |
| 集成     | DB migration v2、activate/deactivate API、门控 402/403、升降级保留数据          |
| E2E      | 设置页激活流程、Pro 功能解锁、Free 限制提示、弹窗交互                          |
| 回归     | M1 全部既有测试不被破坏（无 license 时走 Free 层）                             |

---

## 7. 安全要求

- 私钥绝不进仓库——`.gitignore` 排除 `*.private.pem`。
- License key 在 DB 中存储完整值（用于重新验证），但 API 不返回完整 key。
- `GET /api/license` 返回脱敏 email（如 `u***@example.com`）。
- 公钥可公开（嵌入代码）——这是非对称加密的设计。
- 测试密钥对和生产密钥对必须不同。
- 错误日志不得包含完整 license key。

---

## 8. 文件变更清单（预估）

| 操作 | 路径                                      | 说明                           |
| ---- | ----------------------------------------- | ------------------------------ |
| 新增 | `scripts/gen-license.ts`                  | CLI 签发工具                   |
| 新增 | `server/src/services/license.ts`          | License 验证服务               |
| 新增 | `server/src/lib/license-public-key.ts`    | 公钥常量                       |
| 新增 | `server/src/lib/feature-gate.ts`          | Feature 常量与 Free 资产 ID 列表 |
| 新增 | `server/tests/fixtures/license/`          | 测试密钥对 + 示例 license      |
| 新增 | `server/tests/unit/license.test.ts`       | License 单元测试               |
| 新增 | `server/tests/integration/license.test.ts`| License 集成测试               |
| 新增 | `商业化进度表.md`                         | 进度追踪                       |
| 修改 | `server/src/db/migrations.ts`             | 增加 v2 migration              |
| 修改 | `server/src/app.ts`                       | 注册 license API 端点 + 注入服务 |
| 修改 | `server/src/services/projects.ts`         | 创建项目时门控                 |
| 修改 | `server/src/services/images.ts`           | 预设门控                       |
| 修改 | `server/src/services/themes.ts`           | 主题门控                       |
| 修改 | `server/src/services/materials.ts`        | 素材分析门控                   |
| 修改 | `server/src/services/wechat.ts`           | 添加 X-License-Id header       |
| 修改 | `server/src/pipeline/orchestrator.ts`     | run-all 门控                   |
| 修改 | `web/src/App.tsx`                         | License 设置 UI + Pro 标识     |
| 修改 | `web/src/api/client.ts`                   | 新增 license API 调用方法      |
| 修改 | `.gitignore`                              | 排除 `*.private.pem`           |
| 修改 | `README.md`                               | 商业化章节                     |
| 修改 | `package.json`                            | 版本号 0.2.0                   |
| 修改 | `docker-compose.yml`                      | 镜像版本 0.2.0                 |

---

## 9. 推荐实施顺序

```
第 1 天上午：CM-00（密钥 + 签发工具）+ CM-01（验证服务 + DB）
第 1 天下午：CM-02（License API）+ CM-05（代理层 header）
第 2 天上午：CM-03（功能门控 — 后端）
第 2 天下午：CM-04（设置页 UI + Pro 标识）
第 3 天：CM-06（测试完善 + 文档 + Docker 验收 + 进度表）
```

每个 CM 完成后立即运行 `npm run verify`，确认不破坏既有功能。

---

## 10. 每批交付格式

Claude Code 完成一个工作批次时，交付说明必须包含：

1. 结果：完成了什么，用户现在能做什么。
2. 主要文件：新增/修改的关键路径。
3. 验证：实际运行的命令及通过/失败结果。
4. 未完成：明确留待哪个 CM，不使用含糊的"后续优化"。
5. 进度更新：已同步 `商业化进度表.md` 的具体行。
