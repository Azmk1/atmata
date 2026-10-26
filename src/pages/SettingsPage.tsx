import { useState } from "react";
import type { AppSettings } from "../lib/types";
import { DEFAULT_SETTINGS } from "../lib/defaults";

interface Props {
  settings: AppSettings;
  onChange: (next: AppSettings) => Promise<string | null>;
  loaded: boolean;
  loadError: string | null;
}

export function SettingsPage({ settings, onChange, loaded, loadError }: Props) {
  const [shortcut, setShortcut] = useState(settings.emergencyStopShortcut);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Keep the field in sync when settings load from disk.
  const [synced, setSynced] = useState(settings.emergencyStopShortcut);
  if (settings.emergencyStopShortcut !== synced) {
    setSynced(settings.emergencyStopShortcut);
    setShortcut(settings.emergencyStopShortcut);
  }

  const saveShortcut = async () => {
    const value = shortcut.trim();
    if (!value) {
      setError("Enter a shortcut such as Ctrl+Alt+Shift+Pause.");
      return;
    }
    const err = await onChange({ ...settings, emergencyStopShortcut: value });
    setError(err);
    setNotice(err ? null : "Emergency stop shortcut saved.");
  };

  const toggleReducedMotion = async (checked: boolean) => {
    setNotice(null);
    const err = await onChange({ ...settings, reducedMotion: checked });
    setError(err);
  };

  const resetDefaults = async () => {
    setNotice(null);
    const err = await onChange({
      ...DEFAULT_SETTINGS,
      clicker: settings.clicker,
    });
    setShortcut(DEFAULT_SETTINGS.emergencyStopShortcut);
    setError(err);
    if (!err) setNotice("Defaults restored.");
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-arcane">
          Settings
        </p>
        <h2 className="mt-1 text-2xl font-semibold">Preferences</h2>
        <p className="mt-1 text-sm text-muted">Stored only on this computer.</p>
      </header>

      {!loaded && <p className="text-sm text-muted">Loading settings…</p>}
      {loadError && (
        <p role="alert" className="text-sm text-warn">
          Settings could not be loaded; defaults are shown. {loadError}
        </p>
      )}

      <section
        className="system-panel flex flex-col gap-4 p-5"
        aria-labelledby="shortcut-heading"
      >
        <h3 id="shortcut-heading" className="font-semibold">
          Emergency stop shortcut
        </h3>
        <p className="text-sm text-muted">
          Pressed anywhere on the system, this stops any running automation.Use
          the form Modifier+Modifier+Key, for example Ctrl+Alt+Shift+Pause.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <input
            aria-label="Emergency stop shortcut"
            value={shortcut}
            onChange={(e) => {
              setShortcut(e.target.value);
              setNotice(null);
            }}
            disabled={!loaded}
            className="focus-ring w-64 rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={saveShortcut}
            disabled={
              !loaded || shortcut.trim() === settings.emergencyStopShortcut
            }
            className="focus-ring rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Save shortcut
          </button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </section>

      <section
        className="system-panel flex flex-col gap-3 p-5"
        aria-labelledby="motion-heading"
      >
        <h3 id="motion-heading" className="font-semibold">
          Appearance
        </h3>
        <label className="focus-ring flex cursor-pointer items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={settings.reducedMotion}
            disabled={!loaded}
            onChange={(e) => toggleReducedMotion(e.target.checked)}
            className="h-4 w-4 accent-[var(--color-primary)]"
          />
          Reduce motion
        </label>
        <p className="text-xs text-muted">
          Also follows your operating system's reduced-motion setting.
        </p>
      </section>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={resetDefaults}
          disabled={!loaded}
          className="focus-ring rounded-lg px-4 py-2 text-sm text-muted hover:text-text disabled:opacity-40"
        >
          Restore default preferences
        </button>
        {notice && <span className="text-sm text-success">{notice}</span>}
      </div>
    </div>
  );
}
