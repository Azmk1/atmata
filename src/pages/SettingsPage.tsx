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

  const [toggleA, setToggleA] = useState(settings.toggleAutoClickerShortcut);
  const [toggleK, setToggleK] = useState(settings.toggleKeyPresserShortcut);
  const [toggleRec, setToggleRec] = useState(settings.toggleRecordingShortcut);
  const [togglePlay, setTogglePlay] = useState(settings.togglePlaybackShortcut);

  const saveShortcuts = async () => {
    const next = {
      emergencyStopShortcut: shortcut.trim(),
      toggleAutoClickerShortcut: toggleA.trim(),
      toggleKeyPresserShortcut: toggleK.trim(),
      toggleRecordingShortcut: toggleRec.trim(),
      togglePlaybackShortcut: togglePlay.trim(),
    };
    if (Object.values(next).some((v) => v === "")) {
      setError("Each hotkey needs a value, such as Ctrl+Alt+F1.");
      return;
    }
    // Backend registers all three together and rejects duplicates or OS conflicts.
    const err = await onChange({ ...settings, ...next });
    setError(err);
    setNotice(err ? null : "Hotkeys saved.");
  };

  const hotkeysDirty =
    shortcut.trim() !== settings.emergencyStopShortcut ||
    toggleA.trim() !== settings.toggleAutoClickerShortcut ||
    toggleK.trim() !== settings.toggleKeyPresserShortcut ||
    toggleRec.trim() !== settings.toggleRecordingShortcut ||
    togglePlay.trim() !== settings.togglePlaybackShortcut;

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
      keyPresser: settings.keyPresser,
    });
    setShortcut(DEFAULT_SETTINGS.emergencyStopShortcut);
    setToggleA(DEFAULT_SETTINGS.toggleAutoClickerShortcut);
    setToggleK(DEFAULT_SETTINGS.toggleKeyPresserShortcut);
    setToggleRec(DEFAULT_SETTINGS.toggleRecordingShortcut);
    setTogglePlay(DEFAULT_SETTINGS.togglePlaybackShortcut);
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
          Global hotkeys
        </h3>
        <p className="text-sm text-muted">
          These work anywhere on the system. Use Modifier+Key, for example
          Ctrl+Alt+Shift+Pause. Each hotkey must be different.
        </p>
        <HotkeyField
          label="Emergency stop (stops all automation)"
          value={shortcut}
          disabled={!loaded}
          onChange={(v) => {
            setShortcut(v);
            setNotice(null);
          }}
        />
        <HotkeyField
          label="Toggle Auto Clicker"
          value={toggleA}
          disabled={!loaded}
          onChange={(v) => {
            setToggleA(v);
            setNotice(null);
          }}
        />
        <HotkeyField
          label="Toggle Key Presser"
          value={toggleK}
          disabled={!loaded}
          onChange={(v) => {
            setToggleK(v);
            setNotice(null);
          }}
        />
        <HotkeyField
          label="Start/stop recording"
          value={toggleRec}
          disabled={!loaded}
          onChange={(v) => {
            setToggleRec(v);
            setNotice(null);
          }}
        />
        <HotkeyField
          label="Play/stop macro"
          value={togglePlay}
          disabled={!loaded}
          onChange={(v) => {
            setTogglePlay(v);
            setNotice(null);
          }}
        />
        <p className="text-xs text-muted">
          The recording shortcut and the emergency stop are never recorded into
          a macro. The macro shortcut plays the last macro you opened or saved.
        </p>
        <div>
          <button
            type="button"
            onClick={saveShortcuts}
            disabled={!loaded || !hotkeysDirty}
            className="focus-ring rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-bg hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Save hotkeys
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

function HotkeyField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="font-medium">{label}</span>
      <input
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="focus-ring w-64 rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm"
      />
    </label>
  );
}
