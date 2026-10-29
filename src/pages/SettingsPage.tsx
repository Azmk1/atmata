import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api, isTauri } from "../lib/api";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import { normalizeCombo } from "../lib/hotkeys";
import { ShortcutInput } from "../components/ShortcutInput";
import { InputSafetySettings } from "../components/InputSafetySettings";
import type { AppSettings, MacroSummary, WorkflowSummary } from "../lib/types";

type ShortcutField =
  | "emergencyStopShortcut"
  | "startAutoClickerShortcut"
  | "stopAutoClickerShortcut"
  | "toggleAutoClickerShortcut"
  | "startKeyPresserShortcut"
  | "stopKeyPresserShortcut"
  | "toggleKeyPresserShortcut"
  | "toggleRecordingShortcut"
  | "startPlaybackShortcut"
  | "stopPlaybackShortcut"
  | "togglePlaybackShortcut"
  | "startWorkflowShortcut"
  | "stopWorkflowShortcut"
  | "toggleWorkflowShortcut";

const SHORTCUT_FIELDS: ShortcutField[] = [
  "emergencyStopShortcut",
  "startAutoClickerShortcut",
  "stopAutoClickerShortcut",
  "toggleAutoClickerShortcut",
  "startKeyPresserShortcut",
  "stopKeyPresserShortcut",
  "toggleKeyPresserShortcut",
  "toggleRecordingShortcut",
  "startPlaybackShortcut",
  "stopPlaybackShortcut",
  "togglePlaybackShortcut",
  "startWorkflowShortcut",
  "stopWorkflowShortcut",
  "toggleWorkflowShortcut",
];

const LABELS: Record<ShortcutField, string> = {
  emergencyStopShortcut: "Stop everything",
  startAutoClickerShortcut: "Start Auto Clicker",
  stopAutoClickerShortcut: "Stop Auto Clicker",
  toggleAutoClickerShortcut: "Toggle Auto Clicker",
  startKeyPresserShortcut: "Start Key Presser",
  stopKeyPresserShortcut: "Stop Key Presser",
  toggleKeyPresserShortcut: "Toggle Key Presser",
  toggleRecordingShortcut: "Start/stop recording",
  startPlaybackShortcut: "Start macro playback",
  stopPlaybackShortcut: "Stop macro playback",
  togglePlaybackShortcut: "Toggle macro playback",
  startWorkflowShortcut: "Start workflow",
  stopWorkflowShortcut: "Stop workflow",
  toggleWorkflowShortcut: "Toggle workflow",
};

interface Props {
  settings: AppSettings;
  onChange: (next: AppSettings) => Promise<string | null>;
  loaded: boolean;
  loadError: string | null;
}

export function SettingsPage({ settings, onChange, loaded, loadError }: Props) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [registrationError, setRegistrationError] = useState<string | null>(
    null,
  );
  const [macros, setMacros] = useState<MacroSummary[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);

  // Pick up settings loaded from disk, and the result of the startup registration.
  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    api
      .hotkeyStatus()
      .then((message) => {
        if (!cancelled) setRegistrationError(message);
      })
      .catch(() => {
        // A failure to read the status is not itself an error worth interrupting for.
      });
    Promise.all([api.macroList(), api.workflowList()])
      .then(([macroList, workflowList]) => {
        if (cancelled) return;
        setMacros(macroList);
        setWorkflows(workflowList);
      })
      .catch(() => {
        // The lists are only needed for selection; the shortcut fields still work.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const setShortcut = (field: ShortcutField, value: string) => {
    setDraft((d) => ({ ...d, [field]: value }));
    setNotice(null);
    setError(null);
  };

  /// First duplicate pair among the draft's shortcuts, if any.
  const conflict = findConflict(draft);

  const dirty = SHORTCUT_FIELDS.some(
    (field) => draft[field].trim() !== settings[field].trim(),
  )
    ? true
    : draft.hotkeyMacroId !== settings.hotkeyMacroId ||
      draft.hotkeyWorkflowId !== settings.hotkeyWorkflowId;

  const save = async () => {
    setNotice(null);
    setError(null);
    if (!draft.emergencyStopShortcut.trim()) {
      setError(
        "Emergency stop cannot be unassigned. Record a shortcut such as Ctrl+Alt+Shift+Pause.",
      );
      return;
    }
    if (conflict) {
      setError(conflict);
      return;
    }
    const next: AppSettings = { ...draft };
    for (const field of SHORTCUT_FIELDS) {
      next[field] = next[field].trim();
    }
    const err = await onChange(next);
    if (err) {
      setError(err);
      return;
    }
    setRegistrationError(null);
    setNotice("Hotkeys saved.");
  };

  const restoreDefaults = () => {
    setDraft({
      ...DEFAULT_SETTINGS,
      clicker: settings.clicker,
      keyPresser: settings.keyPresser,
      reducedMotion: settings.reducedMotion,
    });
    setNotice(null);
    setError(null);
  };

  const toggleReducedMotion = async (checked: boolean) => {
    setNotice(null);
    const next = { ...settings, reducedMotion: checked };
    setDraft(next);
    const err = await onChange(next);
    setError(err);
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
      {registrationError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-warn/50 bg-warn/10 p-3 text-sm text-warn"
        >
          <AlertTriangle
            size={16}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span>{registrationError}</span>
        </div>
      )}

      <section
        className="system-panel flex flex-col gap-5 p-5"
        aria-labelledby="shortcut-heading"
      >
        <div>
          <h3 id="shortcut-heading" className="font-semibold">
            Global hotkeys
          </h3>
          <p className="mt-1 text-sm text-muted">
            These work anywhere on the system, even while this window is in the
            background. Record a combination with at least one modifier, then
            press Save. Leaving a Start or Stop action unassigned is supported.
          </p>
          <p className="mt-2 text-sm text-muted">
            <strong className="text-text">Start</strong> only starts an idle
            tool. <strong className="text-text">Stop</strong> only stops a
            running one and never starts anything.{" "}
            <strong className="text-text">Toggle</strong> starts when idle and
            stops when running.
          </p>
        </div>

        <HotkeyGroup title="Emergency stop">
          <ShortcutInput
            label={LABELS.emergencyStopShortcut}
            value={draft.emergencyStopShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("emergencyStopShortcut", v)}
          />
          <p className="text-xs text-muted">
            Stops every tool and releases held keys and buttons. It always has
            priority and cannot be disabled.
          </p>
        </HotkeyGroup>

        <HotkeyGroup title="Auto Clicker">
          <ShortcutInput
            label={LABELS.startAutoClickerShortcut}
            value={draft.startAutoClickerShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("startAutoClickerShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.stopAutoClickerShortcut}
            value={draft.stopAutoClickerShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("stopAutoClickerShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.toggleAutoClickerShortcut}
            value={draft.toggleAutoClickerShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("toggleAutoClickerShortcut", v)}
          />
        </HotkeyGroup>

        <HotkeyGroup title="Key Presser">
          <ShortcutInput
            label={LABELS.startKeyPresserShortcut}
            value={draft.startKeyPresserShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("startKeyPresserShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.stopKeyPresserShortcut}
            value={draft.stopKeyPresserShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("stopKeyPresserShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.toggleKeyPresserShortcut}
            value={draft.toggleKeyPresserShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("toggleKeyPresserShortcut", v)}
          />
        </HotkeyGroup>

        <HotkeyGroup title="Macro playback">
          <Selection
            label="Macro started by the shortcut"
            value={draft.hotkeyMacroId}
            options={macros.map((m) => ({ id: m.id, name: m.name }))}
            emptyHint="Save a macro first. Playback shortcuts do nothing until a saved macro is selected."
            disabled={!loaded}
            onChange={(value) => {
              setDraft((d) => ({ ...d, hotkeyMacroId: value }));
              setNotice(null);
              setError(null);
            }}
          />
          <ShortcutInput
            label={LABELS.startPlaybackShortcut}
            value={draft.startPlaybackShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("startPlaybackShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.stopPlaybackShortcut}
            value={draft.stopPlaybackShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("stopPlaybackShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.togglePlaybackShortcut}
            value={draft.togglePlaybackShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("togglePlaybackShortcut", v)}
          />
          <p className="text-xs text-muted">
            The shortcut plays this saved macro with one repeat, normal speed
            and no start delay. If it was deleted, playback reports an error and
            starts nothing.
          </p>
        </HotkeyGroup>

        <HotkeyGroup title="Workflow Runner">
          <Selection
            label="Workflow started by the shortcut"
            value={draft.hotkeyWorkflowId}
            options={workflows.map((w) => ({ id: w.id, name: w.name }))}
            emptyHint="Save a workflow first. Workflow shortcuts do nothing until a saved workflow is selected."
            disabled={!loaded}
            onChange={(value) => {
              setDraft((d) => ({ ...d, hotkeyWorkflowId: value }));
              setNotice(null);
              setError(null);
            }}
          />
          <ShortcutInput
            label={LABELS.startWorkflowShortcut}
            value={draft.startWorkflowShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("startWorkflowShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.stopWorkflowShortcut}
            value={draft.stopWorkflowShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("stopWorkflowShortcut", v)}
          />
          <ShortcutInput
            label={LABELS.toggleWorkflowShortcut}
            value={draft.toggleWorkflowShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("toggleWorkflowShortcut", v)}
          />
          <p className="text-xs text-muted">
            The workflow is fully validated before any input is sent. An invalid
            graph is reported and nothing runs.
          </p>
        </HotkeyGroup>

        <HotkeyGroup title="Macro Recording">
          <ShortcutInput
            label={LABELS.toggleRecordingShortcut}
            value={draft.toggleRecordingShortcut}
            disabled={!loaded}
            onChange={(v) => setShortcut("toggleRecordingShortcut", v)}
          />
          <p className="text-xs text-muted">
            The recording shortcut and the emergency stop are never recorded
            into a macro.
          </p>
        </HotkeyGroup>

        {conflict && (
          <p role="alert" className="text-sm text-danger">
            {conflict}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={save}
            disabled={!loaded || !dirty}
            className="focus-ring rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-bg hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Save hotkeys
          </button>
          <button
            type="button"
            onClick={restoreDefaults}
            disabled={!loaded}
            className="focus-ring rounded-lg px-4 py-2 text-sm text-muted hover:text-text disabled:opacity-40"
          >
            Restore default hotkeys
          </button>
          {notice && <span className="text-sm text-success">{notice}</span>}
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <p className="text-xs text-muted">
          A global shortcut only starts work after the shortcut's own modifier
          keys have been released, so the target never receives Ctrl or Alt with
          your automated key. Shortcuts do not focus or lock a window; use Input
          safety below for that.
        </p>
      </section>

      <InputSafetySettings />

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
    </div>
  );
}

function HotkeyGroup({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-primary/20 p-4">
      <legend className="px-1 text-sm font-semibold text-arcane">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

function Selection({
  label,
  value,
  options,
  emptyHint,
  disabled,
  onChange,
}: {
  label: string;
  value: string | null;
  options: { id: string; name: string }[];
  emptyHint: string;
  disabled: boolean;
  onChange: (value: string | null) => void;
}) {
  const known = options.some((option) => option.id === value);
  return (
    <label className="flex flex-col gap-2 text-sm">
      <span className="font-medium">{label}</span>
      <select
        value={value ?? ""}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.value || null)}
        className="focus-ring w-full rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
      >
        <option value="">Not selected</option>
        {value && !known && (
          <option value={value}>
            Selected item is missing — choose another
          </option>
        )}
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      {options.length === 0 && (
        <span className="text-xs text-muted">{emptyHint}</span>
      )}
    </label>
  );
}

/// A duplicate assignment is a save-blocking error, named by both actions.
function findConflict(settings: AppSettings): string | null {
  const seen = new Map<string, ShortcutField>();
  for (const field of SHORTCUT_FIELDS) {
    const value = normalizeCombo(settings[field]);
    if (!value) continue;
    const other = seen.get(value);
    if (other) {
      return `${LABELS[field]} uses the same shortcut as ${LABELS[other]}. Choose a different combination.`;
    }
    seen.set(value, field);
  }
  return null;
}

export { findConflict };
