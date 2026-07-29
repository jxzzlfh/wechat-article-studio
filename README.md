# 公众号内容创作流水线工作台

一个面向公众号内容团队的多租户 SaaS 创作工作台：

`素材 → 妙笔生花创作 → 封面与正文配图 → 微信排版 → 推送草稿箱`

在完整保留 M1 创作能力的基础上，现已支持邀请码注册登录、管理员后台、用户级项目/产物/任务隔离，以及每位用户独立配置 LLM、生图和微信公众号 API。

## 快速启动

要求：Node.js 24（见 `.nvmrc`）、npm 11、Python 3 + `markdown`；生产环境推荐直接使用 Docker（见下一节）。

```bash
npm ci
npm run build
export JWT_SECRET="请替换为至少32位随机字符串"               # PowerShell 写法: $env:JWT_SECRET="..."
export SETTINGS_ENCRYPTION_KEY="另一条不同的、至少32位随机字符串"
npm start -w server
```

浏览器访问 `http://服务器IP:6688`。空库首次打开时创建管理员邮箱和密码；后续用户通过管理员生成的邀请码注册。开发模式分别运行：

```powershell
npm run dev
npm run dev:web
```

## Docker Compose / 1Panel 部署

1. 将整个目录上传到服务器，例如 `/opt/wechat-article-studio`。
2. 复制 `.env.example` 为 `.env`，至少替换 `JWT_SECRET` 和 `SETTINGS_ENCRYPTION_KEY`。两者应是不同的 32 位以上随机字符串，不能沿用示例值。
3. 在 1Panel「容器 → 编排」中新建编排，选择本目录的 `docker-compose.yml`，或在终端执行：

```bash
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:6688/healthz
```

4. 访问 `http://服务器IP:6688` 创建第一个管理员。管理员进入「管理后台」生成邀请码；每位用户登录后在「设置」中独立配置并测试 AI 写作、AI 生图和微信公众号。
5. 在 1Panel「网站 → 反向代理」把域名代理到 `http://127.0.0.1:6688`，申请 HTTPS 证书。不要把未加密 HTTP 直接裸露到公网。
6. 微信接口由服务端固定通过 `https://wechat.lifenghua.cn` 中转。设置页的微信测试只获取 token，不创建草稿；若提示 `40164`，把页面显示的服务器出口 IP 加入「公众号后台 → 开发 → 基本配置 → IP 白名单」。

默认数据目录是宿主机 `./data`，可在 `.env` 用 `DATA_PATH=/data/wechat-studio` 修改。容器内 app 以非 root 用户（`node`，uid/gid=1000）运行；启动时 entrypoint（`docker-entrypoint.sh`）会**自动**把 `./data` 归属对齐到 `node`，再用 `gosu` 降权执行主进程（postgres/mysql 官方镜像同款做法）。因此**无论你以谁（含 root）在宿主机上改过 `./data`，每次启动都会自愈**，不会再因 `SQLITE_READONLY` 无限重启——无需手动 `chown`。

> 仅当使用**不含自愈 entrypoint 的旧镜像**时，才需手动执行一次 `chown -R 1000:1000 ./data` 再启动。

为允许 entrypoint 修权限与降权，容器在 `cap_drop: ALL` 基础上只放开了 `CHOWN / SETUID / SETGID` 三项最小能力，并保留 `no-new-privileges`；app 主进程始终以 `node` 运行，只有 PID 1 的 `tini` 以 root 启动（负责跑 entrypoint 后把权限交给 `node`）。

完整的部署步骤、反向代理/HTTPS、备份恢复与避坑速查见 [`部署指南.md`](部署指南.md)。

## 使用流程

### 账号与数据隔离

- 空库首个账号自动成为管理员；旧单用户数据库升级后，原有项目和设置会在此时一次性认领到该管理员名下。
- 管理员可生成、查看和吊销邀请码，管理账号状态、角色、项目上限和任务并发上限，并可为忘记密码的用户重置密码。
- 管理员只看到账号元信息与用量，不能查看其他用户文章、项目产物或 API 密钥，也不能冒充用户登录。
- 普通用户只能看到自己的项目、任务、产物与设置；直接访问其他用户项目或文件统一返回 404。
- 默认每位用户最多 10 个项目、2 个待处理/运行任务；管理员可按用户调整。

### 项目管理

- **新建项目**：点击「＋ 新建项目」会弹出确认弹窗，填好名称后点「确认创建」。名称为空时确认按钮置灰，避免误触建出空项目。
- **重命名**：项目卡片右上角「重命名」入口复用 PATCH 接口，弹窗改名即时生效。
- **删除**：卡片「删除」入口带二次确认弹窗，会提示将永久删除该项目的素材、文章版本、封面与配图、排版结果和推送记录。删除前后端会先摘掉该项目在内存队列里排队的异步任务（`JobQueue.cancelForProject`），避免删完目录又被 runner 重建；DB 级联 + 递归删目录完成清理。

### 分步模式

1. 新建项目，粘贴文本或上传多份 txt/md/docx/pdf。
2. 确认提取结果并生成素材要点。
3. 生成 3 个标题，选择一个，再生成正文；可在 Markdown 编辑器保存新版本。
4. 使用 AI 模式或预设生成封面、配图计划和正文配图。封面强制校验为 2350×1000。
5. 让 AI 推荐主题，或从 34 个主题中选择并渲染。标点修复只作用于副本，原稿不变。
6. 确认标题、摘要、作者和封面后推送。正文非微信图片会先上传 `media/uploadimg`，封面走 `material/add_material`，最后调用 `draft/add`。

### 一键全自动

项目已有确认素材后点击「一键全自动」。它复用同一套分步服务，任一步失败都会停在该步，已成功产物不会回滚。任务事件持久化，刷新页面后仍可查看；服务重启会把遗留运行任务标成可恢复失败。

## 配置与安全

- 用户密码使用 `scrypt` + 随机盐；注册必须持有未过期、未用尽且未吊销的邀请码。
- 会话使用 HttpOnly JWT Cookie，并启用 SameSite、CSRF 双提交和 Origin 校验；生产 Cookie 仅通过 HTTPS 发送。
- API Key/AppSecret 使用 `SETTINGS_ENCRYPTION_KEY` 派生的 AES-256-GCM 密钥加密；页面只返回掩码。
- 设置以用户 ID 分区；微信公众号 access_token 也按用户独立缓存，避免不同公众号串号。
- 所有项目路径都经过根目录边界校验；上传校验扩展名、MIME、magic bytes、数量、大小和 10 万字符上限。
- 远程正文图片只允许 HTTPS，解析到内网/回环/链路本地地址时拒绝下载，禁止重定向并限制 10MB。
- 日志不记录 Cookie、Authorization、密码、API Key、AppSecret 或完整文章正文。

## 验证命令

```bash
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run test:e2e
npm run build
npm run secrets:scan
npm run docker:smoke           # Windows (PowerShell)
npm run docker:smoke:linux     # Linux / macOS（bash 移植版）
sh scripts/backup-restore-smoke.sh
```

集成测试启用 `PIPELINE_MOCK_MODE`，不会消耗 LLM/生图额度，也不会创建真实公众号草稿。真实连通和推送只能由登录用户在设置页/项目推送页显式触发。

## 备份、恢复、升级与回滚

备份需要宿主机安装 Python 3（使用标准库 `sqlite3` 在线备份 API）。在停止写入或短暂停服务后执行：

```bash
docker compose stop app
sh scripts/backup.sh
docker compose start app
```

备份同时包含 SQLite 一致性副本和 `data/projects` 产物。恢复前先保留当前数据，再执行：

```bash
docker compose down
sh scripts/restore.sh backups/studio-时间.sqlite backups/projects-时间.tar.gz
docker compose up -d
curl http://127.0.0.1:6688/healthz
```

升级：先备份，记录当前镜像标签，拉取/替换代码后执行 `docker compose build --pull && docker compose up -d`。单用户旧库会自动升级到 v3；首次打开创建管理员时才会认领原有项目与设置。认领后检查历史项目和设置。回滚：停止新镜像，恢复升级前数据库和项目备份，切回原镜像标签后启动。SQLite migration 可重复执行，但回滚应用版本时必须一并恢复升级前数据库。

## 排错

- `AUTH_CSRF`：刷新页面重新登录；检查反向代理是否正确传递 Host 和 Origin。
- `LLM_*` / `IMAGE_*`：在设置页检查生图服务、API Key 和网络；标准版与 Agent Plan 使用各自的 Key 与端点，429 可重试当前步骤。
- `FORMAT_PROCESS_*`：确认镜像内 `python3 -c "import markdown"` 成功，且 vendor 目录完整。
- `WECHAT_INVALID_IP`：把设置页出口 IP 加入公众号白名单。
- `WECHAT_DUPLICATE`：相同内容已推送；只有明确需要第二份草稿时才勾选强制再次推送。

架构与安全决策在 `docs/adr/`，vendor 来源与哈希在 `server/vendor/PROVENANCE.md`。

## 最近更新

- **多租户 SaaS**：新增邀请码注册、用户登录、管理员后台、项目与设置隔离、用户级配额，以及微信公众号 token 按用户缓存。管理员只管理账号元信息，不能读取用户正文和密钥。
- **数据保留更安全**：自动清理默认关闭；只有显式设置 `CLEANUP_ENABLED=true` 才会运行。
- **项目管理增强**：新建项目由内联表单改为弹窗 + 确认按钮（空名禁用）；项目卡片新增重命名与删除入口，删除带二次确认并在后端摘除队列任务，避免目录被 runner 重建。
- **修复标题不显示**：仅生成标题（正文尚未落盘）时，前端「3 个标题」不再被吞成空。根因是 `getArticle` 把 `article.final.md` 与 `titles.json` 放在同一个 try/catch，读不到正文连带让标题返回 null；现已拆成两次独立读取。

更面向终端用户的操作指引见 [`使用说明书.md`](使用说明书.md)。
