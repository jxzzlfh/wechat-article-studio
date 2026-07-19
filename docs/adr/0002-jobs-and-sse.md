# ADR 0002：持久化任务与可重连 SSE

- 状态：已接受
- 日期：2026-07-17

启动型接口返回 `202 + job_id`。单实例队列一次只执行一个流水线任务，事件写入 `job_events` 后再推送 SSE。客户端通过 `Last-Event-ID` 补发；断开不取消任务。服务启动时将遗留 `running` 标记为 `failed_recoverable`。
