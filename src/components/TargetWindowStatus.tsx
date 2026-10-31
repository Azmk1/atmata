import { useEffect, useState } from "react";
import { api, isTauri } from "../lib/api";
import type { SafetyStatus } from "../lib/types";

/// Compact, live view of the session target lock. Window-relative modes fail closed
/// without this target, so the relevant form shows the same identity the backend checks.
export function TargetWindowStatus() {
  const [status, setStatus] = useState<SafetyStatus | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let alive = true;
    const read = () => {
      api
        .inputSafetyStatus()
        .then((next) => {
          if (alive) setStatus(next);
        })
        .catch(() => {
          // Keep the last known status through a transient read failure.
        });
    };
    void read();
    const timer = window.setInterval(read, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!isTauri()) return null;
  if (!status) {
    return (
      <p className="hud-hint" data-testid="target-window-status">
        Checking the selected target…
      </p>
    );
  }
  if (!status.locked || !status.target) {
    return (
      <p
        className="text-xs text-warn"
        data-testid="target-window-status"
        role="status"
      >
        No target locked. Choose a window in Settings → Input safety before
        starting window-relative input.
      </p>
    );
  }

  const target = status.target;
  return (
    <p className="text-xs" data-testid="target-window-status" role="status">
      <span className="text-muted">Target: </span>
      <span className="font-medium">{target.title || "(untitled)"}</span>
      <span className="text-muted">
        {" "}
        · {target.processName} · PID {target.pid} ·{" "}
      </span>
      <span
        className={
          target.available && target.foreground ? "text-success" : "text-warn"
        }
      >
        {!target.available
          ? "unavailable"
          : target.foreground
            ? "foreground"
            : "not foreground"}
      </span>
      {status.error && <span className="text-warn"> · {status.error}</span>}
    </p>
  );
}
