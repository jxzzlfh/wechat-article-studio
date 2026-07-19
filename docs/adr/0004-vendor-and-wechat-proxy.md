# ADR 0004：排版 vendor 与微信反向代理

- 状态：已接受
- 日期：2026-07-17

M1 vendor xiaohu 排版所需的 `format.py`、标点脚本、模板和 85 个主题，保留 MIT 来源说明。运行时不依赖本机 skill 路径。

微信 API 的默认主机固定为 `https://wechat.lifenghua.cn`，路径和请求契约仍按公众号接口。测试可注入本地 Base URL；不得关闭 TLS 校验或在运行时代码直连官方主机。
