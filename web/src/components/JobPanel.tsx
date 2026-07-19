import type { JobEvent } from "../types";

export function JobPanel({ event }: { event: JobEvent | null }) {
  if (!event) return null;
  return (
    <aside
      className={`job-panel ${event.type.includes("failed") ? "is-error" : ""}`}
      aria-live="polite"
    >
      <div className="job-line">
        <span>{event.message}</span>
        <strong>{event.progress}%</strong>
      </div>
      <div className="progress">
        <i style={{ width: `${event.progress}%` }} />
      </div>
      <small>
        {event.step} · {event.type}
      </small>
    </aside>
  );
}
