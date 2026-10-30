import { useEffect, useRef } from "react";
import type { WorkflowTraceEntry } from "../../lib/types";

function elapsed(ms: number | undefined): string {
  if (ms === undefined) return "";
  if (ms < 1000) return `+${Math.round(ms)} ms`;
  return `+${(ms / 1000).toFixed(1)} s`;
}

/// Last 50 rows from the backend. Auto-scroll follows new rows only while the user
/// is already at the bottom, so reading an older row is not interrupted.
export function WorkflowTrace({ entries }: { entries: WorkflowTraceEntry[] }) {
  const list = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);

  useEffect(() => {
    const element = list.current;
    if (element && atBottom.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [entries]);

  return (
    <details
      className="w-full border-t border-primary/15 pt-2 text-xs"
      open
      data-testid="wf-trace"
    >
      <summary className="cursor-pointer text-muted hover:text-text">
        Execution trace ({entries.length})
      </summary>
      <div className="mt-1 flex items-center justify-between text-[0.65rem] text-muted">
        <span>Last 50 events · newest at the bottom</span>
        <span>Times are relative to run start</span>
      </div>
      <ol
        ref={list}
        onScroll={(event) => {
          const element = event.currentTarget;
          atBottom.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <
            24;
        }}
        className="mt-1 max-h-36 overflow-auto font-mono text-[0.65rem] text-muted"
      >
        {entries.map((entry, index) => (
          <li
            key={`${entry.step}-${entry.nodeId}-${index}`}
            data-testid="wf-trace-entry"
            className="flex flex-wrap items-baseline gap-x-2 border-b border-primary/5 py-0.5 last:border-0"
          >
            <span className="w-14 shrink-0 text-right tabular-nums text-muted/80">
              {elapsed(entry.elapsedMs)}
            </span>
            <span>
              {entry.step} · {entry.action} · {entry.event}
            </span>
            <span className="min-w-0 truncate text-text/80">{entry.title}</span>
            {entry.loopIteration != null && (
              <span className="text-arcane">
                iteration {entry.loopIteration}
              </span>
            )}
            {entry.branch && (
              <span className="text-primary">{entry.branch}</span>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}
