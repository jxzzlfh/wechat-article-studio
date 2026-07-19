# Vendor 来源清单

## xiaohu-wechat-format

- 源路径：`C:/Users/lifenghua/.claude/skills/xiaohu-wechat-format`
- 迁移日期：2026-07-17
- 上游说明许可证：MIT（见 vendor 内 README）
- `format.py` SHA-256：`B0CE3A314C29DD9CF08FAF3A945F5F20BA0058C587EA49B083050FB2961922E9`
- `zh_punctuation_fix.py` SHA-256：`9E229E94C11A55C93B1804B140B864F6FF4C736F4DD346E9C110998E1589035C`
- 主题：85 个 JSON；M1 只在画廊开放前 34 个独特主题，文件全部保留。
- 本地改动：未修改两个 Python 脚本，保留上游 `scripts/` 层级；新增无密钥 `config.json`。运行时不读取本机 skill 配置。

`lfh-wechat-article`、`lfh-image-gen` 和 `lfh-post-to-wechat` 仅作为规则与接口行为参考，逻辑在 TypeScript 服务中重写，未整包复制。
