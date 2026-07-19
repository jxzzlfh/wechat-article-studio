const labels: Record<string, string> = {
  materials: "素材",
  writing: "创作",
  images: "配图",
  formatting: "排版",
  publishing: "推送"
};
const order = Object.keys(labels);

export function StepRail({
  active,
  steps,
  onSelect
}: {
  active: string;
  steps: Record<string, { status: string }>;
  onSelect: (step: string) => void;
}) {
  return (
    <nav className="step-rail" aria-label="创作流程">
      {order.map((step, index) => (
        <button
          key={step}
          className={active === step ? "active" : ""}
          onClick={() => onSelect(step)}
        >
          <span className={`step-dot status-${steps[step]?.status ?? "not_started"}`}>
            {index + 1}
          </span>
          <span>
            <b>{labels[step]}</b>
            <small>{statusText(steps[step]?.status)}</small>
          </span>
        </button>
      ))}
    </nav>
  );
}

function statusText(status = "not_started") {
  return (
    (
      {
        not_started: "未开始",
        queued: "排队中",
        running: "进行中",
        awaiting_user: "待确认",
        succeeded: "已完成",
        failed: "失败",
        stale: "需重跑",
        skipped: "已跳过"
      } as Record<string, string>
    )[status] ?? status
  );
}
