import { useEffect, useState } from "react";
import { api, isTauri } from "../lib/api";
import type { ClickerStatus } from "../lib/types";

const RUNNING_POLL_MS = 150;
const IDLE: ClickerStatus = { state: "idle" };

/// Reads clicker status once on mount, then polls only while a run is active
/// or stopping. An idle app does no background polling.
/// `wakeKey` changes whenever the caller starts a run, so the hook re-reads
/// status immediately and keeps polling until the backend reports idle.
export function useClickerStatus(wakeKey = 0): ClickerStatus {
  const [status, setStatus] = useState<ClickerStatus>(IDLE);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      try {
        const next = await api.clickerStatus();
        if (cancelled) return;
        setStatus(next);
        if (next.state === "running" || next.state === "stopping") {
          timer = setTimeout(tick, RUNNING_POLL_MS);
        }
      } catch {
        // Status is advisory; a failed read keeps the last known value.
      }
    };
    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [wakeKey]);

  return status;
}
