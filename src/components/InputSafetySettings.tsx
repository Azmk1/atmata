import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { api, errorMessage, isTauri } from "../lib/api";
import type { SafetyStatus, WindowTarget } from "../lib/types";

/// Session-only target-window lock. The selected window is identified by HWND plus its
/// process and process creation time; the backend verifies that identity and foreground
/// ownership before every automated input.
export function InputSafetySettings() {
  const [status, setStatus] = useState<SafetyStatus | null>(null);
  const [windows, setWindows] = useState<WindowTarget[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!isTauri()) return;
    try {
      const [nextWindows, nextStatus] = await Promise.all([
        api.inputSafetyList(),
        api.inputSafetyStatus(),
      ]);
      setWindows(nextWindows);
      setStatus(nextStatus);
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    void refresh();
    // Availability and foreground ownership are live; poll only the light status call.
    const timer = window.setInterval(() => {
      api
        .inputSafetyStatus()
        .then(setStatus)
        .catch(() => {
          // A transient status read failure must not wipe a working lock display.
        });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const lock = async (hwnd: number) => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.inputSafetyLock(hwnd));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await api.inputSafetyUnlock());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onToggle = async (checked: boolean) => {
    if (!checked) {
      await unlock();
      return;
    }
    if (!selected) {
      setError("Choose a window first, then turn on target lock.");
      return;
    }
    await lock(Number(selected));
  };

  const target = status?.target ?? null;

  return (
    <section
      className="system-panel flex flex-col gap-4 p-5"
      aria-labelledby="input-safety-heading"
    >
      <div>
        <h3 id="input-safety-heading" className="font-semibold">
          Input safety
        </h3>
        <p className="mt-1 text-sm text-muted">
          Lock automation to one window. While locked, each mouse or key action
          first checks that this window still exists, owns the foreground, and
          owns the click point. If any check fails the run stops and releases
          what it was holding.
        </p>
      </div>

      <label className="focus-ring flex cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          data-testid="input-safety-lock"
          aria-label="Lock input to one window"
          checked={status?.locked ?? false}
          disabled={busy}
          onChange={(e) => void onToggle(e.target.checked)}
          className="h-4 w-4 accent-[var(--color-primary)]"
        />
        Lock input to one window (this session only)
      </label>

      <div className="flex flex-col gap-2">
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Target window</span>
          <select
            data-testid="input-safety-window"
            aria-label="Target window"
            value={selected}
            disabled={busy}
            onChange={(e) => {
              setSelected(e.target.value);
              setError(null);
            }}
            className="focus-ring w-full rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
          >
            <option value="">Choose a window…</option>
            {windows.map((w) => (
              <option key={w.hwnd} value={w.hwnd}>
                {w.title || "(untitled)"} — {w.processName} (PID {w.pid})
                {w.foreground ? " · foreground" : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="input-safety-apply"
            disabled={busy || !selected}
            onClick={() => void lock(Number(selected))}
            className="focus-ring rounded-lg border border-primary/40 px-4 py-2 text-sm font-medium hover:bg-primary/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Lock to selected window
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refresh()}
            className="focus-ring flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:text-text"
          >
            <RefreshCw size={14} aria-hidden="true" />
            Refresh window list
          </button>
        </div>
        {windows.length === 0 && (
          <p className="text-xs text-muted">
            No windows found. Open the target application, then refresh.
          </p>
        )}
      </div>

      {target && (
        <div
          data-testid="input-safety-target"
          className="rounded-lg border border-primary/25 bg-bg/40 p-3 text-sm"
        >
          <p className="font-medium">{target.title || "(untitled)"}</p>
          <p className="mt-1 text-xs text-muted">
            {target.processName} · PID {target.pid} · HWND {target.hwnd}
          </p>
          <p className="mt-1 text-xs">
            <span className="text-muted">Target available: </span>
            <span className={target.available ? "text-success" : "text-danger"}>
              {target.available ? "yes" : "no"}
            </span>
            <span className="text-muted"> · Foreground: </span>
            <span className={target.foreground ? "text-success" : "text-warn"}>
              {target.foreground ? "yes" : "no"}
            </span>
          </p>
        </div>
      )}

      {status?.error && (
        <p
          role="alert"
          data-testid="input-safety-status-error"
          className="flex items-start gap-2 text-sm text-warn"
        >
          <AlertTriangle
            size={16}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span>{status.error}</span>
        </p>
      )}
      {error && (
        <p
          role="alert"
          data-testid="input-safety-error"
          className="text-sm text-danger"
        >
          {error}
        </p>
      )}

      <div className="text-xs text-muted">
        <p>
          Unlocked mode keeps the existing behavior: input goes to whatever is
          under the cursor or in the foreground. Target lock never brings a
          window to the front and never changes focus for you. If the window is
          closed or replaced, the run is refused or stopped; it never falls back
          to an unrelated window.
        </p>
        <p className="mt-2">
          The lock is session-only because a window handle can be reused after a
          restart, so it is deliberately not saved. Fixed click points are
          physical screen pixels, so moving or resizing the target after
          recording can put them outside it; those clicks are refused.
        </p>
      </div>
    </section>
  );
}
