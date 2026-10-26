import { useEffect, useState } from "react";
import { api, isTauri } from "../lib/api";
import type { ClickerStatus } from "../lib/types";

const RUNNING_POLL_MS = 150;
const IDLE: ClickerStatus = { state: "idle" };

/// Polls one automation's status. Reads once on mount, then polls only while
/// the run is running or stopping, so an idle app does no background polling.
/// `wakeKey` changes whenever the caller starts a run, so the hook re-reads
/// immediately instead of waiting for a remount. Shared by every automation tool.
export function useAutomationStatus(
  readStatus: () => Promise<ClickerStatus>,
  wakeKey = 0,
): ClickerStatus {
  const [status, setStatus] = useState<ClickerStatus>(IDLE);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      try {
        const next = await readStatus();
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
    // readStatus is a stable api function reference, so it is not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wakeKey]);

  return status;
}

/// Auto Clicker status. Kept as a named wrapper so existing callers stay unchanged.
export function useClickerStatus(wakeKey = 0): ClickerStatus {
  return useAutomationStatus(api.clickerStatus, wakeKey);
}

/// Key Presser status, polled with the same shared hook.
export function useKeyPresserStatus(wakeKey = 0): ClickerStatus {
  return useAutomationStatus(api.keyPresserStatus, wakeKey);
}

/// Whether a status means a run is in progress.
export function isActive(status: ClickerStatus): boolean {
  return status.state === "running" || status.state === "stopping";
}
