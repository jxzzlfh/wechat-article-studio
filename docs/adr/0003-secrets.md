# ADR 0003：密码与服务密钥

- 状态：已接受
- 日期：2026-07-17

访问密码使用 Node `scrypt` 加随机盐存储。会话使用 HttpOnly JWT Cookie；生产环境经 HTTPS 时启用 Secure。设置中的 API 密钥由 `SETTINGS_ENCRYPTION_KEY` 派生 AES-256-GCM 密钥后加密，GET 只返回配置状态和掩码。密钥不进入日志、SSE、产物或前端状态。
