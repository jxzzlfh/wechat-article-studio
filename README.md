# 公众号内容创作流水线工作台

一个面向普通公众号运营者的单用户网页工作台：

`素材 → 妙笔生花创作 → 封面与正文配图 → 微信排版 → 推送草稿箱`

M1 已包含首次设密、四组设置、txt/md/docx/pdf 素材、标题三选一、分节长文、25 个封面预设、20 个配图预设、34 个排版主题、微信草稿推送、分步/一键模式、持久化任务与 Docker Compose。

## 快速启动

要求：Node.js 24（见 `.nvmrc`）、npm 11、Python 3 + `markdown`；生产环境推荐直接使用 Docker（见下一节）。

```bash
npm ci
npm run build
export JWT_SECRET="请替换为至少32位随机字符串"               # PowerShell 写法: $env:JWT_SECRET="..."
export SETTINGS_ENCRYPTION_KEY="另一条不同的、至少32位随机字符串"
npm start -w server
```

浏览器访问 `http://服务器IP:6688`，首次打开设置访问密码。开发模式分别运行：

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

4. 访问 `http://服务器IP:6688` 完成首次设密。进入「设置」，依次配置并测试 AI 写作、AI 生图和微信公众号。
5. 在 1Panel「网站 → 反向代理」把域名代理到 `http://127.0.0.1:6688`，申请 HTTPS 证书。应用是单用户系统，不应把未加密 HTTP 直接裸露到公网。
6. 微信接口由服务端固定通过 `https://wechat.lifenghua.cn` 中转。设置页的微信测试只获取 token，不创建草稿；若提示 `40164`，把页面显示的服务器出口 IP 加入「公众号后台 → 开发 → 基本配置 → IP 白名单」。

默认数据目录是宿主机 `./data`，可在 `.env` 用 `DATA_PATH=/data/wechat-studio` 修改。容器内 app 以非 root 用户（`node`，uid/gid=1000）运行；启动时 entrypoint（`docker-entrypoint.sh`）会**自动**把 `./data` 归属对齐到 `node`，再用 `gosu` 降权执行主进程（postgres/mysql 官方镜像同款做法）。因此**无论你以谁（含 root）在宿主机上改过 `./data`，每次启动都会自愈**，不会再因 `SQLITE_READONLY` 无限重启——无需手动 `chown`。

> 仅当使用**不含自愈 entrypoint 的旧镜像**时，才需手动执行一次 `chown -R 1000:1000 ./data` 再启动。

为允许 entrypoint 修权限与降权，容器在 `cap_drop: ALL` 基础上只放开了 `CHOWN / SETUID / SETGID` 三项最小能力，并保留 `no-new-privileges`；app 主进程始终以 `node` 运行，只有 PID 1 的 `tini` 以 root 启动（负责跑 entrypoint 后把权限交给 `node`）。

完整的部署步骤、反向代理/HTTPS、备份恢复与避坑速查见 [`部署指南.md`](部署指南.md)。

## 使用流程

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

- 访问密码使用 `scrypt` + 随机盐。
- 会话使用 HttpOnly JWT Cookie，并启用 SameSite、CSRF 双提交和 Origin 校验；生产 Cookie 仅通过 HTTPS 发送。
- API Key/AppSecret 使用 `SETTINGS_ENCRYPTION_KEY` 派生的 AES-256-GCM 密钥加密；页面只返回掩码。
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

升级：先备份，记录当前镜像标签，拉取/替换代码后执行 `docker compose build --pull && docker compose up -d`，再检查健康状态与一个历史项目。回滚：停止新镜像，恢复升级前数据库和项目备份，切回原镜像标签后启动。SQLite migration 可重复执行，但回滚应用版本时必须一并恢复升级前数据库。

## 排错

- `AUTH_CSRF`：刷新页面重新登录；检查反向代理是否正确传递 Host 和 Origin。
- `LLM_*` / `IMAGE_*`：在设置页检查 Base URL、模型、API Key 和网络；429 可重试当前步骤。
- `FORMAT_PROCESS_*`：确认镜像内 `python3 -c "import markdown"` 成功，且 vendor 目录完整。
- `WECHAT_INVALID_IP`：把设置页出口 IP 加入公众号白名单。
- `WECHAT_DUPLICATE`：相同内容已推送；只有明确需要第二份草稿时才勾选强制再次推送。

架构与安全决策在 `docs/adr/`，vendor 来源与哈希在 `server/vendor/PROVENANCE.md`。
