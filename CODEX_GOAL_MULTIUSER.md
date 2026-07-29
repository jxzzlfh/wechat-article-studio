# Codex Goal 模式提示词：为 wechat-article-studio 增加多用户 SaaS 系统

## 目标（一句话）

在现有的**单用户**公众号创作工作台上，增加一套**多租户 SaaS 多用户系统**：邀请码注册登录、管理员后台、用户间数据完全隔离、每用户自配 API（LLM/生图/微信），各自独立完成「素材 → 创作 → 配图 → 排版 → 推送草稿箱」全流程。**不破坏** M1 既有功能与测试。

---

## 第 0 步：开工前必读（先读代码再动手，不要凭空猜）

- `server/src/app.ts`（路由、preHandler 鉴权、CSRF、session 签发）—— 你要改的核心。
- `server/src/db/migrations.ts`（v1 schema）、`server/src/db/database.ts`。
- `server/src/lib/security.ts`（scrypt 哈希、AES-256-GCM 加解密、掩码）—— **直接复用，不要换方案**。
- `server/src/services/settings.ts`（全局设置，要改成按用户）。
- `server/src/services/projects.ts`（项目无归属，要加 user_id 与归属校验）。
- `server/src/services/wechat.ts`（token 缓存单份、共用代理）。
- `server/src/config.ts`（配置项）。
- `PRD-COMMERCIAL.md` / `COMMERCIAL_TASKBOOK.md` —— **只读了解背景，本次不要实现 License**。

---

## 第 1 步：已锁定的产品决策（不要改、不要重新讨论、不要自作主张）

1. **形态**：多租户 **SaaS**（同一实例多个用户）。
2. **注册**：**邀请码注册**。不开放自由注册。
3. **首次流程**：**保留一个「引导建管理员」的首次流程**（空库首次访问 → 建第一个管理员账号）。
4. **微信代理**：**全员共用现有代理** `https://wechat.lifenghua.cn`（单一出口 IP），不改 `WECHAT_API_BASE_URL`。所有用户都得把这个出口 IP 加进各自公众号白名单（40164 已有处理）。
5. **无邮件基础设施**：不发验证邮件、不做自助找回密码。**忘记密码由管理员重置**。邀请码由管理员后台生成、私下分发。
6. **管理员权限边界（重要）**：管理员**只管账号与配额**——能建号/禁用/启用/删除、重置密码、调配额、生成与管理邀请码、查看账号元信息（邮箱、角色、注册时间、项目数）。管理员**不能**：查看用户文章正文/产物、拿到任何用户 API Key 明文、冒充登录（impersonate）用户。密钥一律加密存储、接口只回掩码。
7. **配额默认值**：每用户项目数上限 = **10**（管理员可调）；每用户并发任务上限 = **2**（管理员可调）。磁盘限额本期不做，但管理后台展示每用户用量。
8. **自动清理**：SaaS 模式下**默认关闭**「项目 5 天自动清理」（`config.ts` 的 `CLEANUP_ENABLED` 默认 false），保留开关供管理员按需开启。
9. **License（Free/Pro）本次一律不做**。提示词中任何 License/付费门控相关逻辑都视为越界。
10. **不引入新依赖**：鉴权/邀请码/哈希全部用 Node.js `node:crypto` 原生 + 现有库；前端尽量沿用现有模式，必要时用 hash 路由自行实现，不引路由库。

---

## 第 2 步：技术规格

### 2.1 数据库（新增 migration **v3**，v2 留给将来的 licenses，不要占用）

新增两张表：

```sql
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',            -- 'admin' | 'user'
  display_name TEXT NOT NULL DEFAULT '',
  is_disabled INTEGER NOT NULL DEFAULT 0,
  project_limit INTEGER NOT NULL DEFAULT 10,
  job_concurrency_limit INTEGER NOT NULL DEFAULT 2,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (role IN ('admin','user'))
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,                     -- 创建该码的管理员 user.id
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  bind_email TEXT,                              -- 可选：限定只能被该邮箱注册
  expires_at TEXT,                              -- 可选：过期时间
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invite_codes_code ON invite_codes(code);
```

改造既有表（归属归属用**应用层 + 引导认领**保证，不强依赖 SQLite FK）：

```sql
ALTER TABLE projects ADD COLUMN user_id TEXT;                          -- 归属用户
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, updated_at DESC);

-- settings 增加 user 维度（重建表）：
CREATE TABLE settings_new (
  user_id TEXT NOT NULL,
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  is_secret INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(user_id, namespace, key)
);
INSERT INTO settings_new(user_id, namespace, key, value, is_secret, updated_at)
  SELECT '__unclaimed__', namespace, key, value, is_secret, updated_at FROM settings;
DROP TABLE settings;
ALTER TABLE settings_new RENAME TO settings;
```

- **升级兼容**：既有单用户库里的项目（`user_id` 为 NULL）和设置（`user_id='__unclaimed__'`）**不丢**。在「引导建管理员」时（见 2.2），把所有 `user_id IS NULL` 的项目和 `user_id='__unclaimed__'` 的设置**一次性认领**到新管理员名下。
- 旧的 `auth` 表（单用户密码）**保留但不再使用**，新鉴权基于 `users` 表。

### 2.2 鉴权与会话

- `SessionPayload` 仍为 `{ sub, csrf }`，其中 `sub` 改为 **user.id**（不再是写死的 `"owner"`）。
- `preHandler`：`jwtVerify` 后**按 sub 从 users 表加载用户**；用户不存在或 `is_disabled=1` → 抛 401（`AUTH_REQUIRED` / `AUTH_DISABLED`）。把用户挂到 `request.user = { id, email, role, displayName, projectLimit, jobConcurrencyLimit }`。
- CSRF 双提交校验逻辑**不变**。
- 端点（`/api/auth/setup`、`/api/auth/register`、`/api/auth/login`、`/api/auth/session` 保持在 `publicPaths`）：
  - `GET /api/auth/session` → `{ setup_required: <users 表为空>, authenticated, user: {id,email,role,displayName}|null }`。
  - `POST /api/auth/setup`（仅当 users 表为空，否则 409）：body `{ email, password }`。创建第一个 `role='admin'` 用户；**随即把所有 `user_id IS NULL` 的项目和 `user_id='__unclaimed__'` 的设置认领到该管理员**；签发 session。
  - `POST /api/auth/register`：body `{ email, password, invite_code }`。校验邀请码（存在、未吊销、未过期、`used_count < max_uses`、若 `bind_email` 非空则必须等于 email）。**在一个事务内**创建 `role='user'` 用户并对该码 `used_count + 1`；签发 session。
  - `POST /api/auth/login`（限频 5 次/分钟）：body `{ email, password }`。用 `verifyPassword` 校验；`is_disabled=1` → 401；成功更新 `last_login_at`，签发 session。
  - `POST /api/auth/logout`：清 cookie（沿用现有实现）。
- 密码强度沿用现有 `passwordSchema`（≥10 位）。

### 2.3 邀请码

- 生成：`crypto.randomBytes` 产出 ≥24 字符的 urlsafe 字符串。
- 管理员后台 API（见 2.4）创建/列出/吊销。
- 注册时校验在事务内完成，避免并发重复使用。

### 2.4 管理员后台 API（统一前缀 `/api/admin`，需 `request.user.role === 'admin'` 守卫，否则 403）

用户管理：
- `GET /api/admin/users`：列表，**只返回元信息**（id, email, role, displayName, is_disabled, project_limit, job_concurrency_limit, created_at, last_login_at, 项目数）。**绝不**返回 password_hash、设置、密钥、正文。
- `GET /api/admin/users/:id`：单个，同上字段限制。
- `PATCH /api/admin/users/:id`：可改 displayName / role / project_limit / job_concurrency_limit。**不能把最后一个 admin 降级**。
- `POST /api/admin/users/:id/disable` 与 `/enable`。
- `POST /api/admin/users/:id/reset-password`：body `{ new_password }` → 写新哈希（管理员线下告知用户）。
- `DELETE /api/admin/users/:id`：**禁止删除自己**、**禁止删除最后一个 admin**；级联删除该用户所有项目（逐个调用 `projects.remove`，复用既有「删项目 + 摘队列任务 + 删目录」逻辑）及其设置。

邀请码管理：
- `POST /api/admin/invites`：body `{ maxUses?, expiresInHours?, bindEmail? }` → 返回 `{ id, code, ... }`。
- `GET /api/admin/invites`：列表 + 计算状态（`available` / `exhausted` / `expired` / `revoked`）。
- `DELETE /api/admin/invites/:id`：吊销（置 `revoked_at`）。

### 2.5 数据隔离改造（**核心，最容易出事**）

- `ProjectService` 全部方法加 `userId` 维度：`list(userId)`、`get(userId, id)`、`create(userId, ...)`、`update(userId, id, ...)`、`remove(userId, id)`、`setStep(userId, ...)`、`markDownstreamStale(userId, ...)`。
  - `get(userId, id)`：查到后若 `project.user_id !== userId` → **抛 404**（不抛 403，避免泄露项目存在性；管理员也不例外，管理员看不到用户内容）。
  - `create(userId, ...)`：写入 `user_id = userId`，并先做配额检查（见 2.7）。
- `app.ts` 里**每一个** `/api/projects/:id...` 路由都把 `request.user.id` 作为 `userId` 传入。所有子资源（素材/配图/产物/任务）的访问都必须发生在「项目归属已校验」之后；对 `/materials/:materialId`、`/images/:imageId` 这类带二级 id 的路由，额外校验该子资源确实属于已校验的项目（纵深防御）。
- `/assets/:projectId/*` 静态产物路由：**先**校验该项目归属当前用户，再返回文件。
- `JobQueue.enqueue` 增加 `userId` 维度；任务从 DB 恢复时也按 user 归属。

### 2.6 每用户设置与密钥

- `SettingsService` 全部方法加 `userId`：`getPublic(userId)`、`update(userId, input)`、`get(userId, namespace, key, fallback)`、`getInternal(userId, namespace?)`。所有 SQL 加 `WHERE user_id=?`。
- `GET /api/settings`、`PUT /api/settings` 操作的是 `request.user.id` 的设置。
- 消费方（`LlmService` / `ImageGenerationService` / `WechatService`）在**调用时**拿到 `userId`：HTTP 请求里取 `request.user.id`；任务运行器（`*Runner`）里从项目的 `user_id` 解析。
- 加密仍用全局 `SETTINGS_ENCRYPTION_KEY`（单密钥加密各用户的密钥即可，符合既定模型）。

### 2.7 配额

- 项目上限：`projects.create` 内 `SELECT count(*) FROM projects WHERE user_id=?`，若 `>= user.project_limit` → 抛 `USER_PROJECT_LIMIT`（402/403 任选其一并在错误体里说明）。
- 并发任务上限：`JobQueue.enqueue(userId, ...)` 前 `SELECT count(*) FROM jobs WHERE ... AND user_id=? AND status IN ('pending','running')`，若 `>= user.job_concurrency_limit` → 抛 `USER_JOB_LIMIT`（可重试提示）。
- 后台「每用户用量」用 `SELECT count(*) ... GROUP BY user_id` 之类聚合。

### 2.8 微信 access_token 缓存按用户隔离（**关键 bug 点**）

当前 `WechatService` 用单个 `this.token` 缓存——多用户下会串号。改造为：
- `private tokenByUser = new Map<string, TokenCache>()` 与 `private tokenPromiseByUser = new Map<string, Promise<string>>()`。
- `getAccessToken(userId)`：按 userId 读写；读取 `settings.get(userId, 'wechat', 'app_id'/'app_secret')`。
- `WechatService` 的所有方法（`publishRunner`、`test`、`uploadBodyImages` 等）都带 `userId`。`publishRunner` 内从项目的 `user_id` 解析 userId 后透传。
- `test()` 用当前请求用户的微信配置测试。

### 2.9 自动清理默认关闭

- `loadConfig`：`cleanupEnabled` 默认改为 `false`（保留 `CLEANUP_ENABLED=true` 显式开启）。文档注明。

### 2.10 前端（web）

- 新增页面（遵循现有前端模式与样式，**不引路由库**；用视图状态或 hash 路由）：
  - 引导建管理员页（仅 `setup_required` 时）：邮箱 + 密码。
  - 登录页：邮箱 + 密码。
  - 注册页：邮箱 + 密码 + 邀请码。
- 启动时调 `/api/auth/session`：`setup_required` → 引导页；未登录 → 登录页。
- App 外壳右上角加用户菜单：显示 displayName/邮箱 + 角色徽章 + 登出。
- 管理后台视图（仅 admin 可见入口）：用户表（列表 / 启用禁用 / 重置密码 / 改配额与角色 / 删除）、邀请码面板（生成 / 列表 / 吊销）。
- 设置页 UI 逻辑不变（后端已按用户隔离），可加「当前账号」标识。
- 项目相关视图不变（由后端按用户过滤）。

---

## 第 3 步：硬约束与禁止事项

- **不破坏 M1**：写作/配图/排版/推送核心流程的逻辑不变；每改一个 service 立即跑 `npm run verify`，必须全绿。
- **不实现 License / 付费门控**（Free/Pro 一律不做）。
- **管理员不得**返回用户密钥明文、文章正文，或支持 impersonate。
- **不引入新依赖**（鉴权/邀请码用 `node:crypto`；前端不引路由库）。
- **不改微信代理地址**，全员共用。
- 现有 API 的**成功响应结构保持向后兼容**（多用户改造表现为「过滤」+「新增端点/字段」，不破坏既有 200 结构）。
- 不把任何密码、密钥、AppSecret、真实邀请码写进仓库或日志（沿用现有 redact 规则）。

---

## 第 4 步：验收标准（全部需满足）

- 全新库：首次访问 → 引导建管理员 → 登录进空项目列表。
- 管理员后台生成邀请码 → 某用户用该码注册 → 登录 → 只看到自己的（空）项目。
- **隔离**：用户 A 直接访问用户 B 的项目 URL → 404；用户 A 的设置/产物对 B 不可见。
- **每用户 API**：用户各自配置 LLM/生图/微信 Key，互不影响；用户 A 推送草稿不影响用户 B（token 缓存按用户隔离，不串号）。
- **配额**：超过项目上限创建被拒；并发任务超限被拒。
- **管理员**：能禁用/启用/重置密码/删除用户、改配额与角色、管邀请码；**不能**查看任意用户正文/密钥/impersonate。删除最后一个 admin、删除自己被拒。
- **邀请码**：过期 / 用尽 / 吊销后注册被拒；`bind_email` 不符被拒。
- **升级兼容**：把现有单用户库跑 v3 后，既有项目和设置被首个管理员认领，数据不丢，老测试不破。
- `npm run verify` 全绿；新增多用户/隔离/邀请码/管理后台的单元 + 集成测试（集成测试用 `PIPELINE_MOCK_MODE`，不消耗真实额度、不建真实草稿）。

---

## 第 5 步：验证命令

```bash
npm run lint
npm run typecheck
npm run test
npm run test:integration
npm run test:e2e
npm run build
npm run verify        # 上面全套
```

---

## 第 6 步：推荐实施顺序（分批，每批后跑 verify）

1. **DB v3**：users / invite_codes 表、projects.user_id、settings 重建、引导认领逻辑、弃用 auth。
2. **鉴权**：preHandler 加载用户 + 禁用检查、setup/register/login/logout/session 端点。
3. **邀请码**：管理员邀请码 API + 注册校验（事务）。
4. **数据隔离**：ProjectService 等 service 加 userId、所有 `:projectId` 路由透传、子资源与 /assets 归属校验。
5. **每用户设置 + 微信 token 按 user 缓存**。
6. **配额**：项目上限 + 并发任务上限。
7. **管理员用户管理 API**。
8. **前端**：引导/登录/注册页、外壳用户菜单、管理后台视图。
9. **清理默认关闭 + 测试补全 + 文档更新（README 加多用户/管理员/邀请码说明）+ verify 全绿**。

每完成一批：运行 `npm run verify`，确认不破坏既有功能，再进入下一批。
