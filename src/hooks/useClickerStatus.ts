import { useEffect, useState } from "react";
import { api, isTauri } from "../lib/api";
import type {
  ClickerStatus,
  MacroPlaybackStatus,
  RecorderStatus,
  WorkflowStatus,
} from "../lib/types";

const RUNNING_POLL_MS = 150;
/// Slow idle poll, so a run started outside this page (a global hotkey, or the
/// Dashboard's emergency stop) is still reflected. A hotkey start would otherwise
/// leave the page and the Dashboard showing a stale state, which is the same bug
/// class as the Phase 1 "stayed Idle after Start" defect.
const IDLE_POLL_MS = 1000;

const IDLE: ClickerStatus = { state: "idle" };
const IDLE_RECORDER: RecorderStatus = {
  state: "idle",
  events: 0,
  elapsedMs: 0,
  dropped: 0,
  message: null,
};
const IDLE_PLAYBACK: MacroPlaybackStatus = {
  state: "idle",
  progress: { index: 0, eventCount: 0, repeat: 1, repeatCount: 1 },
  stats: { sent: 0, failed: 0 },
  message: null,
};

/// One polling loop for every automation tool, so no tool duplicates its own.
///
/// `read` and `isActive` must be stable references (module-level api calls and
/// predicates), which is why they are not effect dependencies.
function usePolled<T>(
  read: () => Promise<T>,
  initial: T,
  isActive: (value: T) => boolean,
  wakeKey = 0,
): T {
  const [value, setValue] = useState<T>(initial);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      try {
        const next = await read();
        if (cancelled) return;
        setValue(next);
        timer = setTimeout(
          tick,
          isActive(next) ? RUNNING_POLL_MS : IDLE_POLL_MS,
        );
      } catch {
        // Status is advisory; a failed read keeps the last known value and retries.
        if (!cancelled) timer = setTimeout(tick, IDLE_POLL_MS);
      }
    };
    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wakeKey]);

  return value;
}

const clickerActive = (status: ClickerStatus) =>
  status.state === "running" || status.state === "stopping";

/// Tool status, polled while a run is active and once a second otherwise.
/// `wakeKey` changes whenever the caller starts a run, so the hook re-reads immediately.
export function useAutomationStatus(
  readStatus: () => Promise<ClickerStatus>,
  wakeKey = 0,
): ClickerStatus {
  return usePolled(readStatus, IDLE, clickerActive, wakeKey);
}

/// Auto Clicker status. Kept as a named wrapper so existing callers stay unchanged.
export function useClickerStatus(wakeKey = 0): ClickerStatus {
  return useAutomationStatus(api.clickerStatus, wakeKey);
}

/// Key Presser status, polled with the same shared hook.
export function useKeyPresserStatus(wakeKey = 0): ClickerStatus {
  return useAutomationStatus(api.keyPresserStatus, wakeKey);
}

const recorderActive = (status: RecorderStatus) =>
  status.state === "preparing" ||
  status.state === "recording" ||
  status.state === "stopping";

export function useRecorderStatus(wakeKey = 0): RecorderStatus {
  return usePolled(api.recorderStatus, IDLE_RECORDER, recorderActive, wakeKey);
}

const playbackActive = (status: MacroPlaybackStatus) =>
  status.state === "running" ||
  status.state === "paused" ||
  status.state === "stopping";

export function useMacroPlaybackStatus(wakeKey = 0): MacroPlaybackStatus {
  return usePolled(
    api.macroPlaybackStatus,
    IDLE_PLAYBACK,
    playbackActive,
    wakeKey,
  );
}

const workflowActive = (status: WorkflowStatus) =>
  status.state === "running" || status.state === "stopping";

const IDLE_WORKFLOW: WorkflowStatus = {
  state: "idle",
  workflowId: null,
  workflowName: null,
  progress: { index: 0, total: 0, completed: 0, nodeId: null },
  paused: false,
  message: null,
};

/// Workflow runner status. Polled while a run is active and once a second otherwise,
/// so a hotkey-free run still comes back to Idle in the UI.
export function useWorkflowStatus(wakeKey = 0): WorkflowStatus {
  return usePolled(api.workflowStatus, IDLE_WORKFLOW, workflowActive, wakeKey);
}

/// Whether a status means a run is in progress.
export function isActive(status: ClickerStatus): boolean {
  return status.state === "running" || status.state === "stopping";
}

/// Whether the recorder is capturing right now.
export function isRecording(status: RecorderStatus): boolean {
  return recorderActive(status);
}

/// Whether macro playback is running, paused or stopping.
export function isPlaying(status: MacroPlaybackStatus): boolean {
  return playbackActive(status);
}
