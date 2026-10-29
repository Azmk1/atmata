import { useEffect, useState } from "react";
import { Play, Square, AlertTriangle, Crosshair } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { DEFAULT_CLICKER } from "../lib/defaults";
import { validateClickerConfig, MIN_INTERVAL_MS } from "../lib/validation";
import { statusLabel } from "../lib/status";
import { useClickerStatus } from "../hooks/useClickerStatus";
import { ShortcutHints } from "../components/ShortcutHints";
import type { AppSettings, ClickerConfig, MouseButton } from "../lib/types";

interface Props {
  settings: AppSettings;
  onSettingsChange: (next: AppSettings) => Promise<string | null>;
}

export function AutoClickerPage({ settings, onSettingsChange }: Props) {
  const [config, setConfig] = useState<ClickerConfig>(settings.clicker);
  const [formError, setFormError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [runCount, setRunCount] = useState(0);
  const status = useClickerStatus(runCount);

  // Pick up settings loaded from disk after first render.
  useEffect(() => {
    setConfig(settings.clicker);
  }, [settings.clicker]);

  const running = status.state === "running" || status.state === "stopping";
  const validation = validateClickerConfig(config);

  const set = <K extends keyof ClickerConfig>(
    key: K,
    value: ClickerConfig[K],
  ) => {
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
      await api.clickerStart(config);
      setRunCount((n) => n + 1);
    } catch (e) {
      setFormError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    try {
      await api.clickerStop();
    } catch (e) {
      setFormError(errorMessage(e));
    }
  };

  const save = async () => {
    const error = await onSettingsChange({ ...settings, clicker: config });
    setSaveNotice(error ? null : "Settings saved.");
    if (error) setFormError(error);
  };

  const reset = () => {
    setConfig(DEFAULT_CLICKER);
    setSaveNotice(null);
  };

  const stats = "stats" in status ? status.stats : null;
  const message = status.state === "error" ? status.message : null;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <header>
        <p className="hud-label text-arcane">Auto Clicker · System input</p>
        <h2 className="mt-1 text-2xl font-semibold tracking-wide">
          Repeat mouse clicks
        </h2>
        <p className="mt-1 text-sm text-muted">
          Sends normal mouse input to whatever window is focused. Press the
          emergency stop shortcut at any time to halt.
        </p>
        <div className="mt-3">
          <ShortcutHints
            settings={settings}
            start="startAutoClickerShortcut"
            stop="stopAutoClickerShortcut"
            toggle="toggleAutoClickerShortcut"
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
            data-testid="clicker-state"
            data-state={status.state}
          >
            {statusLabel(status)}
          </p>
        </div>
        <div className="flex gap-6 text-sm">
          <Counter label="Successful" value={stats?.successfulClicks} />
          <Counter label="Failed" value={stats?.failedClicks} />
        </div>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={start}
            data-testid="clicker-start"
            disabled={running || busy || validation !== null}
            className="focus-ring inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-bg transition-colors hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play size={16} aria-hidden="true" /> Start
          </button>
          <button
            type="button"
            onClick={stop}
            data-testid="clicker-stop"
            disabled={!running}
            className="focus-ring inline-flex items-center gap-2 rounded-lg border border-danger/60 px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Square size={16} aria-hidden="true" /> Stop
          </button>
        </div>
        <p className="w-full text-xs text-muted">
          Successful counts clicks the operating system accepted; it does not
          confirm the target application reacted.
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
        <Field label="Mouse button" hint="Which button to click.">
          <select
            value={config.button}
            aria-label="Mouse button"
            data-testid="clicker-button"
            disabled={running}
            onChange={(e) => set("button", e.target.value as MouseButton)}
            className="focus-ring w-full rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
          >
            <option value="left">Left</option>
            <option value="right">Right</option>
            <option value="middle">Middle</option>
          </select>
        </Field>

        <Field
          label="Interval (ms)"
          hint={`Minimum ${MIN_INTERVAL_MS} ms. Faster values are rejected.`}
        >
          <NumberInput
            testId="clicker-interval"
            value={config.intervalMs}
            min={MIN_INTERVAL_MS}
            disabled={running}
            onChange={(v) => set("intervalMs", v)}
            label="Interval in milliseconds"
          />
        </Field>

        <Field
          label="Repeat"
          hint="Stop after a fixed count, or run until stopped."
        >
          <div className="flex gap-3">
            <select
              value={config.repeatMode}
              disabled={running}
              onChange={(e) =>
                set("repeatMode", e.target.value as ClickerConfig["repeatMode"])
              }
              className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
              aria-label="Repeat mode"
              data-testid="clicker-repeat-mode"
            >
              <option value="count">Fixed count</option>
              <option value="continuous">Continuous</option>
            </select>
            {config.repeatMode === "count" && (
              <NumberInput
                testId="clicker-count"
                value={config.repeatCount}
                min={1}
                disabled={running}
                onChange={(v) => set("repeatCount", v)}
                label="Repeat count"
              />
            )}
          </div>
        </Field>

        <Field
          label="Start delay (ms)"
          hint="Wait before the first click, to give you time to focus a window."
        >
          <NumberInput
            testId="clicker-delay"
            value={config.startDelayMs}
            min={0}
            disabled={running}
            onChange={(v) => set("startDelayMs", v)}
            label="Start delay in milliseconds"
          />
        </Field>

        <Field
          label="Position"
          hint="Click at the current cursor position, or at fixed screen coordinates."
        >
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={config.positionMode}
              disabled={running}
              onChange={(e) =>
                set(
                  "positionMode",
                  e.target.value as ClickerConfig["positionMode"],
                )
              }
              className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
              aria-label="Position mode"
              data-testid="clicker-position-mode"
            >
              <option value="current">Current cursor</option>
              <option value="fixed">Fixed coordinates</option>
            </select>
            {config.positionMode === "fixed" && (
              <>
                <NumberInput
                  testId="clicker-x"
                  value={config.x}
                  disabled={running}
                  onChange={(v) => set("x", v)}
                  label="X coordinate"
                />
                <NumberInput
                  testId="clicker-y"
                  value={config.y}
                  disabled={running}
                  onChange={(v) => set("y", v)}
                  label="Y coordinate"
                />
              </>
            )}
            <Crosshair size={16} className="text-muted" aria-hidden="true" />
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

function Counter({
  label,
  value,
}: {
  label: string;
  value: number | undefined;
}) {
  return (
    <div>
      <p className="hud-label">{label}</p>
      <p
        className="hud-value text-lg font-semibold"
        data-testid={`counter-${label.toLowerCase()}`}
      >
        {value ?? "—"}
      </p>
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
  value,
  min,
  disabled,
  onChange,
  label,
  testId,
}: {
  value: number;
  min?: number;
  disabled?: boolean;
  onChange: (v: number) => void;
  label: string;
  testId: string;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      data-testid={testId}
      value={Number.isNaN(value) ? "" : value}
      min={min}
      step={1}
      disabled={disabled}
      onChange={(e) =>
        onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))
      }
      className="focus-ring w-32 rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm tabular-nums disabled:opacity-50"
    />
  );
}
