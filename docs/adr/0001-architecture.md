# ADR 0001：M1 单体工作台架构

- 状态：已接受
- 日期：2026-07-17

M1 使用 npm workspace：Fastify 服务端、React/Vite 前端、SQLite 元数据和项目文件目录。长文本、图片、HTML 与 Prompt 落文件，SQLite 只保存索引和状态。前端构建产物由 Fastify 单端口托管，Docker 运行时包含 Node 与 Python 排版依赖。

这样可保持单用户部署简单，同时通过 service、pipeline、jobs 三层边界为后续扩展留出空间。
