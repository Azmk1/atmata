import { useState } from "react";
import { Play, Square, AlertTriangle } from "lucide-react";
import { api, errorMessage, toPressRequest } from "../lib/api";
import { DEFAULT_PRESS } from "../lib/defaults";
import { validatePressConfig, MIN_INTERVAL_MS } from "../lib/validation";
import { statusLabel } from "../lib/status";
import { useAutomationStatus } from "../hooks/useClickerStatus";
import { ShortcutHints } from "../components/ShortcutHints";
import type { AppSettings, PressConfig } from "../lib/types";

interface Props {
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => Promise<string | null>;
}

export function KeyPresserPage({ settings, onSettingsChange }: Props) {
  const [config, setConfig] = useState<PressConfig>(settings.keyPresser);
  const [formError, setFormError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [runCount, setRunCount] = useState(0);
  const status = useAutomationStatus(api.keyPresserStatus, runCount);

  const running = status.state === "running" || status.state === "stopping";
  const validation = validatePressConfig(config);

  const set = <K extends keyof PressConfig>(key: K, value: PressConfig[K]) => {
    setConfig((c) => ({ ...c, [key]: value }));
    setSaveNotice(null);
  };

  const start = async () => {
    setFormError(null);
    if (validation) {
      setFormError(validation);
      return;
    }
    setBusy(true);
    try {
      await api.keyPresserStart(toPressRequest(config));
      setRunCount((n) => n + 1);
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    try {
      await api.keyPresserStop();
    } catch (e) {
      setFormError(errorMessage(e));
    }
  };

  const save = async () => {
    const error = await onSettingsChange({ ...settings, keyPresser: config });
    setSaveNotice(error ? null : "Settings saved.");
    if (error) setFormError(error);
  };

  const reset = () => {
    setConfig(DEFAULT_PRESS);
    setSaveNotice(null);
  };

  const stats = "stats" in status ? status.stats : null;
  const message = status.state === "error" ? status.message : null;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header>
        <p className="hud-label text-arcane">Key Presser · System input</p>
        <h2 className="mt-1 text-2xl font-semibold tracking-wide">
          Repeat key presses
        </h2>
        <p className="mt-1 text-sm text-muted">
          Sends keys to whatever window is focused. Press the emergency stop
          shortcut at any time to halt.
        </p>
        <div className="mt-3">
          <ShortcutHints
            settings={settings}
            start="startKeyPresserShortcut"
            stop="stopKeyPresserShortcut"
            toggle="toggleKeyPresserShortcut"
          />
        </div>
      </header>

      <section
        className="system-panel flex flex-wrap items-center justify-between gap-4 p-5"
        aria-label="Execution"
      >
        <div>
          <p className="hud-label">State</p>
          <p
            className="hud-value text-lg font-semibold"
            role="status"
            data-testid="keypresser-state"
            data-state={status.state}
          >
            {statusLabel(status)}
          </p>
        </div>
        <div className="flex gap-6 text-sm">
          <div>
            <p className="hud-label">Successful</p>
            <p
              className="hud-value text-lg font-semibold"
              data-testid="keypresser-successful"
            >
              {stats?.successfulClicks ?? "—"}
            </p>
          </div>
          <div>
            <p className="hud-label">Failed</p>
            <p
              className="hud-value text-lg font-semibold"
              data-testid="keypresser-failed"
            >
              {stats?.failedClicks ?? "—"}
            </p>
          </div>
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={start}
            data-testid="keypresser-start"
            disabled={running || busy || validation !== null}
            className="focus-ring inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-bg transition-colors hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play size={16} aria-hidden="true" /> Start
          </button>
          <button
            type="button"
            onClick={stop}
            data-testid="keypresser-stop"
            disabled={!running}
            className="focus-ring inline-flex items-center gap-2 rounded-lg border border-danger/60 px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Square size={16} aria-hidden="true" /> Stop
          </button>
        </div>
        <p className="w-full text-xs text-muted">
          Successful counts presses the operating system accepted; it does not
          confirm the target application reacted. A press interrupted by Stop is
          not counted.
        </p>
      </section>

      {(formError || message) && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-danger/50 bg-danger/10 p-3 text-sm text-danger"
        >
          <AlertTriangle
            size={16}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span>{formError ?? message}</span>
        </div>
      )}

      <section
        className="system-panel grid gap-5 p-5 md:grid-cols-2"
        aria-label="Configuration"
      >
        <Field
          label="Key combination"
          hint="Type a key such as E, F5, Space, or Ctrl+S. It is not a global shortcut."
        >
          <input
            aria-label="Key combination"
            data-testid="keypresser-combo"
            value={config.combo}
            disabled={running}
            onChange={(e) => set("combo", e.target.value)}
            placeholder="E"
            className="focus-ring w-full rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
          />
        </Field>

        <Field
          label="Interval (ms)"
          hint={`Time between presses. Minimum ${MIN_INTERVAL_MS} ms.`}
        >
          <NumberInput
            testId="keypresser-interval"
            label="Interval in milliseconds"
            value={config.intervalMs}
            disabled={running}
            onChange={(v) => set("intervalMs", v)}
          />
        </Field>

        <Field
          label="Hold (ms)"
          hint="How long each key stays down. 0 means a tap."
        >
          <NumberInput
            testId="keypresser-hold"
            label="Hold in milliseconds"
            value={config.holdMs}
            disabled={running}
            onChange={(v) => set("holdMs", v)}
          />
        </Field>

        <Field
          label="Start delay (ms)"
          hint="Wait before the first press, to focus a window."
        >
          <NumberInput
            testId="keypresser-delay"
            label="Start delay in milliseconds"
            value={config.startDelayMs}
            disabled={running}
            onChange={(v) => set("startDelayMs", v)}
          />
        </Field>

        <Field
          label="Repeat"
          hint="Stop after a fixed count, or run until stopped."
        >
          <div className="flex gap-3">
            <select
              aria-label="Repeat mode"
              data-testid="keypresser-repeat-mode"
              value={config.continuous ? "continuous" : "count"}
              disabled={running}
              onChange={(e) =>
                set("continuous", e.target.value === "continuous")
              }
              className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
            >
              <option value="count">Fixed count</option>
              <option value="continuous">Continuous</option>
            </select>
            {!config.continuous && (
              <NumberInput
                testId="keypresser-count"
                label="Repeat count"
                value={config.repeatCount}
                disabled={running}
                onChange={(v) => set("repeatCount", v)}
              />
            )}
          </div>
        </Field>
      </section>

      {validation && (
        <p className="text-sm text-warn" role="note">
          {validation}
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={running || validation !== null}
          className="focus-ring rounded-lg border border-arcane/50 px-4 py-2 text-sm text-arcane transition-colors hover:bg-arcane/10 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Save settings
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={running}
          className="focus-ring rounded-lg px-4 py-2 text-sm text-muted hover:text-text disabled:opacity-40"
        >
          Reset to defaults
        </button>
        {saveNotice && (
          <span className="text-sm text-success">{saveNotice}</span>
        )}
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">{label}</span>
      {children}
      <span className="text-xs text-muted">{hint}</span>
    </div>
  );
}

function NumberInput({
  label,
  testId,
  value,
  disabled,
  onChange,
}: {
  label: string;
  testId: string;
  value: number;
  disabled?: boolean;
  onChange: (v: number) => void;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      data-testid={testId}
      value={Number.isNaN(value) ? "" : value}
      step={1}
      disabled={disabled}
      onChange={(e) =>
        onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))
      }
      className="focus-ring w-32 rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm tabular-nums disabled:opacity-50"
    />
  );
}
