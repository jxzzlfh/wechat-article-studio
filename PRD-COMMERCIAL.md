# 公众号创作工作台 — 商业化产品需求文档（PRD）

- 版本：v1.0
- 日期：2026-07-19
- 前置依赖：`PRD.md` v1.1（M1 MVP 已完成）
- 商业化代号：License & Monetization（下称"商业化模块"）

---

## 1. 背景与商业化定位

### 1.1 现状

M1 MVP 已交付完整的 5 步创作流水线（素材 → 创作 → 配图 → 排版 → 推送），具备分步 + 一键全自动两种模式，Docker 自托管部署。当前**零商业化代码**——无 license、无付费、无功能门控。

### 1.2 商业化约束

| 约束                     | 影响                                                                 |
| ------------------------ | -------------------------------------------------------------------- |
| 用户自带 API Key（BYOK） | **排除按调用量收费和积分制**——用户直接为 LLM/生图付费，平台不经手    |
| 自托管部署               | 用户控制二进制——纯客户端 license 存在被绕过风险                      |
| 单用户架构               | 短期不做多租户 SaaS                                                  |
| 微信代理层可控            | `wechat.lifenghua.cn` 是唯一服务端控制点，可作为 license 校验的兜底层 |

### 1.3 核心商业化定位

> **卖的不是算力，而是 Workflow + Prompt + Theme 三件套。**

BYOK 模式下平台零算力成本，纯利润率接近 100%。用户付费获取的价值：

1. **流水线编排**——5 步自动化 + 一键全自动，单独调 API 无法复现
2. **Prompt 工程**——"妙笔生花"写作体系、分段续写、素材分析，经打磨的 prompt 是核心 IP
3. **主题与预设库**——34+ 排版主题、25 封面预设、20 插图预设，持续增值
4. **微信推送通道**——代理层 + 图片换链 + 草稿发布一站式

---

## 2. 商业化路径（渐进式三阶段）

```
Phase 1（验证期）          Phase 2（增长期）           Phase 3（规模期）
离线 License Key           在线 License + 订阅        多用户/主题市场
┌──────────────┐         ┌───────────────────┐      ┌──────────────────┐
│ Ed25519 签名   │         │ CF Worker License   │      │ 多公众号支持       │
│ Free + Pro 买断 │  ──→   │ 月付/年付/买断       │  ──→ │ Team 层级          │
│ 功能门控       │         │ 代理层 license 校验   │      │ 主题市场 UGC       │
│ 2-3 天         │         │ 1-2 周               │      │ 1-2 月             │
└──────────────┘         └───────────────────┘      └──────────────────┘
```

**本 PRD 范围：Phase 1（离线 License）+ Phase 2 代理层校验的前置准备。**

Phase 2 完整在线 License Server 和 Phase 3 多用户/SaaS 化不在本轮范围。

---

## 3. Phase 1 功能需求详述

### 3.1 License 层级与功能矩阵

| 维度                 | Free（免费）               | Pro（付费）             |
| -------------------- | -------------------------- | ----------------------- |
| 项目数量             | 同时存在 ≤ 3 个            | 无限制                  |
| 流水线模式           | 仅分步模式                 | 分步 + 一键全自动       |
| 排版主题             | 5 个基础主题               | 全部 34+ 主题           |
| 封面预设             | 5 个基础预设               | 全部 25 预设            |
| 插图预设             | 5 个基础预设               | 全部 20 预设            |
| AI 推荐主题          | 可用                       | 可用                    |
| 微信推送             | 可用（不限次）             | 可用                    |
| Prompt 归档查看      | 不可用                     | 可用                    |
| 素材分析（AI 要点）  | 不可用                     | 可用                    |
| License 有效期       | 永久                       | 买断永久 / 按发行版绑定 |
| 技术支持             | 社区                       | 优先                    |

> 设计原则：Free 层要**足够好用**以吸引用户走完全流程，Pro 层解锁的是**效率**和**完整度**。不能让 Free 层残废到无法体验核心价值。

### 3.2 Free 层开放的基础资产 ID

| 类型     | 开放的 ID（5 个）                                                           |
| -------- | --------------------------------------------------------------------------- |
| 排版主题 | `elegant-essay`, `simple-ink`, `minimal-gray`, `warm-journal`, `tech-clean` |
| 封面预设 | `blueprint`, `elegant`, `cinematic`, `gradient-minimal`, `tech-dark`        |
| 插图预设 | `hand-drawn-edu`, `storytelling`, `flat-infographic`, `tech-explainer`, `ink-notes-flow` |

> 具体 ID 以代码中的实际 preset 数据为准，上述为建议值。实施时从现有预设中选取最具代表性的 5 个。

### 3.3 License Key 签发与验证

#### 3.3.1 签发流程（开发者侧）

1. 使用 Ed25519 密钥对（私钥保管在开发者本机，不进仓库）
2. License payload 结构：

```json
{
  "id": "lic_xxxxxxxxxxxxxxxx",
  "email": "user@example.com",
  "tier": "pro",
  "features": ["run-all", "all-themes", "all-presets", "prompts-view", "material-analysis"],
  "max_projects": -1,
  "issued_at": "2026-07-20T00:00:00Z",
  "expires_at": null,
  "version_constraint": ">=0.1.0 <2.0.0"
}
```

3. 签名附加在 payload 后，组成 `base64(payload).base64(signature)` 格式的 license key
4. `version_constraint` 可选：用于按大版本限制，实现"买断当前大版本"模型

#### 3.3.2 验证流程（App 侧）

1. 用户在设置页输入 license key
2. 后端解析 payload、用内置公钥验签
3. 验证通过：tier 和 features 存入 SQLite `licenses` 表，标记 `activated_at`
4. 每次 app 启动从 DB 加载 license 状态到内存缓存
5. **离线验证，不联网**——私钥签名已保证不可伪造
6. 错误处理：签名无效、已过期、版本不匹配 → 回退 Free 层

#### 3.3.3 签发工具

提供 `scripts/gen-license.ts` CLI 工具：

```bash
npx tsx scripts/gen-license.ts \
  --email user@example.com \
  --tier pro \
  --features run-all,all-themes,all-presets,prompts-view,material-analysis \
  --expires 2027-07-20 \
  --private-key ./keys/license.private.pem
```

输出 license key 字符串，可直接发给用户。

### 3.4 功能门控（Feature Gate）

#### 3.4.1 门控服务

新增 `server/src/services/license.ts`，核心接口：

```typescript
interface LicenseInfo {
  tier: "free" | "pro";
  features: Set<string>;
  maxProjects: number;
  expiresAt: Date | null;
  valid: boolean;
}

// 核心方法
activate(licenseKey: string): LicenseInfo     // 激活
current(): LicenseInfo                        // 当前状态
hasFeature(feature: string): boolean          // 功能检查
canCreateProject(): boolean                   // 项目数量检查
allowedThemeIds(): string[]                   // 允许的主题
allowedCoverPresetIds(): string[]             // 允许的封面预设
allowedIllustrationPresetIds(): string[]      // 允许的插图预设
```

#### 3.4.2 门控点

| 受控 API                                  | 门控逻辑                                                 | 未授权响应                         |
| ----------------------------------------- | -------------------------------------------------------- | ---------------------------------- |
| `POST /api/projects`                      | Free 层检查现有项目数 ≤ 3                                | 402 + "升级 Pro 解锁无限项目"      |
| `POST /api/projects/:id/run-all`          | 需要 `run-all` feature                                   | 402 + "升级 Pro 解锁一键全自动"    |
| `POST /api/projects/:id/materials/analyze`| 需要 `material-analysis` feature                         | 402 + "升级 Pro 解锁素材分析"      |
| `GET /api/projects/:id/prompts`           | 需要 `prompts-view` feature                              | 402 + "升级 Pro 查看 Prompt 归档"  |
| `GET /api/image-presets`                  | 返回时按 tier 过滤预设列表                               | 不报错，只返回 Free 层可用预设     |
| `GET /api/projects/:id/format/themes`     | 返回时按 tier 过滤主题列表                               | 不报错，只返回 Free 层可用主题     |
| `POST /api/projects/:id/cover`            | 校验请求中的 preset 是否在允许列表内                     | 403 + "该预设需要 Pro 授权"        |
| `POST /api/projects/:id/illustrations/plan`| 校验请求中的 preset 是否在允许列表内                    | 403 + "该预设需要 Pro 授权"        |
| `POST /api/projects/:id/format`           | 校验请求中的 theme 是否在允许列表内                      | 403 + "该主题需要 Pro 授权"        |

#### 3.4.3 门控实现方式

采用**服务层检查**而非路由中间件——在各 service 的业务方法内调用 `license.hasFeature()` / `license.canCreateProject()`。

理由：
- 门控逻辑与业务逻辑紧密耦合（如项目数量依赖 project service 的计数）
- 预设/主题的过滤需要在数据返回层面处理，不是简单的 403
- 减少一层抽象，更容易维护

### 3.5 数据库变更

新增 `licenses` 表：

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

通过 migration v2 添加，不影响现有 v1 schema。

### 3.6 设置页 UI 变更

在设置页新增第五个分组 **"授权管理"**，位于最顶部：

| 元素                     | 说明                                                               |
| ------------------------ | ------------------------------------------------------------------ |
| 当前层级标识             | "Free 版" / "Pro 版" 标识，Pro 显示绿色徽章                       |
| License Key 输入框       | 粘贴 license key，点击"激活"按钮                                  |
| 激活状态信息             | 已激活：显示 tier、邮箱（脱敏）、激活时间、过期时间（若有）       |
| 功能对比表               | 紧凑的 Free vs Pro 对比表，突出 Pro 解锁的功能                     |
| 获取 License 链接        | 指向购买页面的外部链接（可配置）                                   |
| 切换/注销 License 按钮   | 允许更换或移除 license（移除后回退 Free）                          |

#### 3.6.1 受限功能的 UI 提示

在被门控的功能处显示 **Pro 徽章 + 锁定提示**，而非完全隐藏：

- 一键全自动按钮：灰显 + "Pro" 标记 + 点击弹出升级提示
- 主题画廊：受限主题显示模糊缩略图 + 锁图标，可预览但不可选用
- 预设卡片墙：同上，受限预设显示锁定状态
- 项目新建：达到上限时按钮变为"升级 Pro 创建更多项目"
- Prompt 归档：标签页显示 "Pro" 徽章

### 3.7 项目列表页适配

已有项目若使用了 Pro 预设/主题，降级后：

- 项目仍可查看、编辑文章、手动执行 Free 层可用的步骤
- 不可重新生成使用了 Pro 预设的封面/配图（已生成的图片保留）
- 不可使用 Pro 主题重新排版（已排版的 HTML 保留）
- 不可执行一键全自动

### 3.8 微信代理层 License 校验（Phase 2 前置准备）

本阶段仅做**前置准备**，不实际启用代理层校验：

1. 推送请求增加 `X-License-Id` header（license ID 或 "free"）
2. 代理层暂时透传不校验
3. 日志记录 license ID，为 Phase 2 的代理层限速/校验积累数据

---

## 4. 定价模型

### 4.1 推荐定价（可调整）

| 方案     | 价格         | 说明                                         |
| -------- | ------------ | -------------------------------------------- |
| Free     | ¥0           | 永久免费，3 项目 + 基础主题/预设              |
| Pro 买断 | ¥299         | 当前大版本永久有效                            |
| Pro 年费 | ¥99/年       | 含新版本 + 新主题/预设 + 优先支持             |

### 4.2 定价理据

- 用户每月 LLM/生图 API 费用约 ¥50-200
- 本工具让 API 消费更有效率 → 2-3 个月回本是合理锚点
- ¥299 买断 ≈ 年费 ¥99 × 3，让用户自行权衡
- Free 层引流 → Pro 转化，典型 freemium 模式

### 4.3 购买渠道（本期不实现自动化）

- 手动发放 license key（微信 / 邮件）
- 接入自动发卡平台属于 Phase 2 范围

---

## 5. 非功能需求

| 项         | 要求                                                                         |
| ---------- | ---------------------------------------------------------------------------- |
| 安全       | Ed25519 公钥编译进 app，私钥不进仓库；license key 在 DB 中全文存储但不回传前端 |
| 性能       | License 校验纯内存操作，不增加 API 延迟                                       |
| 向前兼容   | 无 license 的老用户升级后自动进入 Free 层，所有已有数据保留                    |
| 向后兼容   | Pro 用户降级到 Free 后已有项目/产物保留，仅限制新操作                          |
| 可扩展     | feature flag 设计支持未来新增门控点，无需改动 license 签发逻辑                 |

---

## 6. 已冻结的决策

| 决策点                     | 结论                                                                                                             |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 签名算法                   | Ed25519（Node.js crypto 原生支持，签名 64 字节，体积小，无需外部包）                                            |
| License 格式               | `base64url(JSON payload).base64url(signature)`，人类可读 payload 方便调试                                       |
| 门控方式                   | 服务层内联检查，不用路由中间件                                                                                   |
| Free 层预设/主题数量       | 各 5 个，可后续调整但不低于 3 个                                                                                 |
| 未激活等同 Free            | 不区分"未激活"和"Free 层"——没有 license 就是 Free                                                               |
| DB 加密                    | License key 存储不加密（已有 SETTINGS_ENCRYPTION_KEY 保护 API key；license key 本身不含敏感信息）                |
| 代理层校验                 | Phase 1 只埋 header，Phase 2 才启用校验                                                                          |
| 自动发卡                   | Phase 1 手动发放，Phase 2 对接平台                                                                               |
| SaaS / 多租户              | 不在当前路线图，仅当 Phase 2 达到 100+ 活跃用户时重新评估                                                        |

---

## 7. 里程碑

| 阶段               | 范围                                                                                          | 预期工期 | 交付                                |
| ------------------ | --------------------------------------------------------------------------------------------- | -------- | ----------------------------------- |
| **CM-1 License**   | Ed25519 签发/验证、Free/Pro 功能门控、设置页 License UI、DB migration v2、受限 UI 提示         | 2-3 天   | 可激活 license 并门控全部 Pro 功能  |
| **CM-2 代理前置**  | 推送请求携带 License header、代理层日志记录                                                    | 0.5 天   | 为 Phase 2 代理层校验做数据准备     |
| **CM-3 验收打包**  | 测试覆盖、README 更新、Free→Pro 升降级全流程验证、Docker 镜像更新                              | 1 天     | 可发布的商业化版本                  |

---

## 8. 风险与开放问题

| #   | 风险/问题                          | 应对                                                                                          |
| --- | ---------------------------------- | --------------------------------------------------------------------------------------------- |
| 1   | License key 被共享                 | Phase 1 接受此风险；Phase 2 在线校验 + 代理层兜底可吊销                                       |
| 2   | 用户修改源码绕过 license 检查      | 自托管产品的固有风险；代理层校验是终极方案                                                    |
| 3   | Free 层太弱导致用户流失            | 5 主题/5 预设 + 微信推送不限——确保能走完全流程                                                |
| 4   | Free 层太强导致无人付费            | 一键全自动 + 完整主题库是 Pro 的核心差异化价值                                                |
| 5   | 旧版本无 license 表                | Migration v2 自动创建，老用户无缝升级到 Free 层                                               |
| 6   | Ed25519 密钥对管理                 | 私钥存开发者本机 `~/.wechat-studio-keys/`；README 说明备份策略                                |
