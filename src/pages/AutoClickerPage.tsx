import { useEffect, useState } from "react";
import { Play, Square, Crosshair } from "lucide-react";
import { api, errorMessage } from "../lib/api";
import { DEFAULT_CLICKER } from "../lib/defaults";
import { validateClickerConfig, MIN_INTERVAL_MS } from "../lib/validation";
import { statusLabel } from "../lib/status";
import { useClickerStatus } from "../hooks/useClickerStatus";
import { ShortcutHints } from "../components/ShortcutHints";
import { Callout, PageHeader, PanelHeader } from "../components/hud";
import { TargetWindowStatus } from "../components/TargetWindowStatus";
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
      <PageHeader
        eyebrow="Auto Clicker · System input"
        title="Repeat mouse clicks"
        description="Sends normal mouse input to whatever window is focused. Press the emergency stop shortcut at any time to halt."
        meta={
          <ShortcutHints
            settings={settings}
            start="startAutoClickerShortcut"
            stop="stopAutoClickerShortcut"
            toggle="toggleAutoClickerShortcut"
          />
        }
      />

      <section
        className="system-panel flex flex-col gap-4 p-5"
        aria-label="Execution"
      >
        <PanelHeader
          label="Execution"
          chip="CLK"
          aside={
            <div className="flex gap-6 text-sm">
              <Counter label="Successful" value={stats?.successfulClicks} />
              <Counter label="Failed" value={stats?.failedClicks} />
            </div>
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-4">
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
          <div className="flex gap-2">
            <button
              type="button"
              onClick={start}
              data-testid="clicker-start"
              disabled={running || busy || validation !== null}
              className="hud-button hud-button--primary"
            >
              <Play size={16} aria-hidden="true" /> Start
            </button>
            <button
              type="button"
              onClick={stop}
              data-testid="clicker-stop"
              disabled={!running}
              className="hud-button hud-button--danger"
            >
              <Square size={16} aria-hidden="true" /> Stop
            </button>
          </div>
        </div>
        <p className="text-xs text-muted">
          Successful counts clicks the operating system accepted; it does not
          confirm the target application reacted.
        </p>
      </section>

      {(formError || message) && (
        <Callout tone="danger">{formError ?? message}</Callout>
      )}

      <section
        className="system-panel grid gap-5 p-5 md:grid-cols-2"
        aria-label="Configuration"
      >
        <div className="md:col-span-2">
          <PanelHeader label="Configuration" chip="CFG" />
        </div>
        <Field label="Mouse button" hint="Which button to click.">
          <select
            value={config.button}
            aria-label="Mouse button"
            data-testid="clicker-button"
            disabled={running}
            onChange={(e) => set("button", e.target.value as MouseButton)}
            className="hud-input"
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
              className="hud-input w-auto"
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
          hint="Click at the cursor, at fixed physical-screen coordinates, or inside the locked target's client area."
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
              className="hud-input w-auto"
              aria-label="Position mode"
              data-testid="clicker-position-mode"
            >
              <option value="current">Current cursor</option>
              <option value="fixed">Screen absolute</option>
              <option value="window">Window client relative</option>
            </select>
            {config.positionMode !== "current" && (
              <>
                <NumberInput
                  testId="clicker-x"
                  value={config.x}
                  disabled={running}
                  onChange={(v) => set("x", v)}
                  label={
                    config.positionMode === "window"
                      ? "Client X coordinate"
                      : "Screen X coordinate"
                  }
                />
                <NumberInput
                  testId="clicker-y"
                  value={config.y}
                  disabled={running}
                  onChange={(v) => set("y", v)}
                  label={
                    config.positionMode === "window"
                      ? "Client Y coordinate"
                      : "Screen Y coordinate"
                  }
                />
              </>
            )}
            <Crosshair size={16} className="text-muted" aria-hidden="true" />
          </div>
          {config.positionMode === "window" && <TargetWindowStatus />}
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
          className="hud-button hud-button--outline"
        >
          Save settings
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={running}
          className="hud-button hud-button--ghost"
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
      <span className="hud-field-label">{label}</span>
      {children}
      <span className="hud-hint">{hint}</span>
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
      className="hud-input hud-input--number"
    />
  );
}
