import { useCallback, useEffect, useState } from "react";
import {
  Circle,
  FilePlus,
  Pause,
  Play,
  Save,
  Square,
  Wrench,
} from "lucide-react";
import { api, errorMessage } from "../lib/api";
import {
  isPlaying,
  isRecording,
  useMacroPlaybackStatus,
  useRecorderStatus,
} from "../hooks/useClickerStatus";
import { MacroTimeline } from "../components/MacroTimeline";
import { MacroLibrary } from "../components/MacroLibrary";
import { ShortcutHints } from "../components/ShortcutHints";
import { Callout, PageHeader, PanelHeader } from "../components/hud";
import { TargetWindowStatus } from "../components/TargetWindowStatus";
import {
  MAX_REPEAT,
  MAX_SPEED,
  MAX_START_DELAY_MS,
  MIN_SPEED,
  formatDuration,
  validateMacro,
} from "../lib/macro";
import type {
  AppSettings,
  CoordinateMode,
  MacroDocument,
  MacroEvent,
  MacroSummary,
} from "../lib/types";

interface Props {
  settings: AppSettings;
}

/// Stable serialisation of the parts of a macro the user edits, used to tell whether
/// the editor holds unsaved changes.
function snapshot(doc: MacroDocument): string {
  return JSON.stringify({ name: doc.name, events: doc.events });
}

export function MacroRecorderPage({ settings }: Props) {
  // Bumped after every action that changes backend state, so the pollers re-read
  // immediately instead of waiting for the next tick.
  const [wake, setWake] = useState(0);
  const bump = () => setWake((n) => n + 1);
  const recorder = useRecorderStatus(wake);
  const playback = useMacroPlaybackStatus(wake);

  const [draft, setDraft] = useState<MacroDocument | null>(null);
  const [savedAs, setSavedAs] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [library, setLibrary] = useState<MacroSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [recordKeys, setRecordKeys] = useState(true);
  const [coordinateMode, setCoordinateMode] =
    useState<CoordinateMode>("screen");
  const [speed, setSpeed] = useState(1);
  const [repeat, setRepeat] = useState(1);
  const [startDelay, setStartDelay] = useState(0);
  const [busy, setBusy] = useState(false);

  const recording = isRecording(recorder);
  const playing = isPlaying(playback);
  const pendingRecording = recorder.state === "ready";
  const problem = draft ? validateMacro(draft) : null;
  const dirty =
    draft !== null && (savedAs === null || savedAs !== snapshot(draft));

  const loadLibrary = useCallback(async () => {
    try {
      setLibrary(await api.macroList());
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  /** Asks before throwing away unsaved editor changes. */
  const confirmReplace = (what: string): boolean => {
    if (!dirty) return true;
    return window.confirm(
      `You have unsaved changes to "${draft?.name ?? "this macro"}". ${what} and lose them?`,
    );
  };

  const startRecording = async () => {
    setError(null);
    setNotice(null);
    if (!confirmReplace("Start a new recording")) return;
    setBusy(true);
    try {
      await api.recorderStart(recordKeys, coordinateMode);
      setDraft(null);
      setSavedAs(null);
      setSelected(null);
      bump();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const stopRecording = async () => {
    try {
      await api.recorderStop();
      bump();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  /** Moves the finished recording from the backend into the editor. */
  const claimRecording = async () => {
    setError(null);
    try {
      const doc = await api.recorderTake();
      if (!doc) return;
      setDraft(doc);
      setSavedAs(null);
      setSelected(doc.events.length > 0 ? 0 : null);
      setNotice(
        `Loaded ${doc.events.length} recorded events into the editor. Save to keep them.`,
      );
      bump();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const discardRecording = async () => {
    if (!window.confirm("Discard this recording? It has not been saved."))
      return;
    try {
      await api.recorderDiscard();
      setNotice("Recording discarded.");
      bump();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const newDraft = async () => {
    if (!confirmReplace("Create a new macro")) return;
    setError(null);
    try {
      const doc = await api.macroNew("Untitled macro");
      setDraft(doc);
      setSavedAs(null);
      setSelected(null);
      setNotice("New macro. Insert events, then save it.");
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const saveDraft = async () => {
    if (!draft) return;
    setError(null);
    setNotice(null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      await api.macroSave(draft);
      setSavedAs(snapshot(draft));
      setNotice("Macro saved.");
      await loadLibrary();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const playDraft = async () => {
    if (!draft) return;
    setError(null);
    setNotice(null);
    if (problem) {
      setError(problem);
      return;
    }
    try {
      await api.macroPlay(draft, repeat, speed, startDelay);
      bump();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const pausePlayback = () => {
    bump();
    void api.macroPause().catch((e) => setError(errorMessage(e)));
  };
  const resumePlayback = () => {
    bump();
    void api.macroResume().catch((e) => setError(errorMessage(e)));
  };
  const stopPlayback = () => {
    bump();
    void api.macroStopPlayback().catch((e) => setError(errorMessage(e)));
  };

  const repair = async () => {
    if (!draft) return;
    setError(null);
    try {
      const outcome = await api.macroRepair(draft);
      setDraft(outcome.document);
      setSelected(null);
      setNotice(
        outcome.removed === 0
          ? "Nothing to repair."
          : `Repaired: ${outcome.notes.join(" ")}`,
      );
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const openMacro = async (id: string) => {
    if (!confirmReplace("Open another macro")) return;
    setError(null);
    try {
      const doc = await api.macroLoad(id);
      setDraft(doc);
      setSavedAs(snapshot(doc));
      setSelected(doc.events.length > 0 ? 0 : null);
      setNotice(`Opened "${doc.name}".`);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const importMacro = async (json: string) => {
    if (!confirmReplace("Import a macro")) return;
    const doc = await api.macroImport(json);
    setDraft(doc);
    setSavedAs(snapshot(doc));
    setSelected(doc.events.length > 0 ? 0 : null);
    setNotice(`Imported "${doc.name}".`);
    await loadLibrary();
  };

  const setEvents = (events: MacroEvent[]) => {
    if (!draft) return;
    setDraft({ ...draft, events });
  };

  const statsLabel =
    playback.state === "idle"
      ? "—"
      : `${playback.progress.index + 1} / ${playback.progress.eventCount}`;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader
        eyebrow="Macro Recorder · Local data only"
        title="Record, edit and replay"
        description="Records real mouse and keyboard input into a structured timeline. Nothing leaves this computer, and nothing is saved until you save it."
        meta={
          <div className="flex flex-col gap-2">
            <ShortcutHints
              settings={settings}
              start="startPlaybackShortcut"
              stop="stopPlaybackShortcut"
              toggle="togglePlaybackShortcut"
            />
            <ShortcutHints
              settings={settings}
              toggle="toggleRecordingShortcut"
            />
          </div>
        }
      />

      {error && (
        <Callout tone="danger" testId="macro-error">
          {error}
        </Callout>
      )}
      {notice && (
        <Callout tone="success" testId="macro-notice">
          {notice}
        </Callout>
      )}

      {/* ------------------------------------------------------------ recording */}
      <section
        className="system-panel flex flex-col gap-4 p-5"
        aria-label="Recording"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <PanelHeader label="Recorder" chip="REC" />
            <p
              className="mt-1 flex items-center gap-2 text-lg font-semibold"
              role="status"
              data-testid="macro-recorder-state"
              data-state={recorder.state}
            >
              <span
                className={`inline-block h-2.5 w-2.5 rounded-full ${
                  recording
                    ? "animate-pulse bg-danger shadow-[0_0_8px_var(--color-danger)]"
                    : recorder.state === "ready"
                      ? "bg-success"
                      : "bg-muted"
                }`}
                aria-hidden="true"
              />
              {recorderLabel(recorder.state)}
            </p>
          </div>
          <div className="flex gap-6 text-sm">
            <Stat
              label="Captured"
              testId="macro-recorder-events"
              value={recorder.events}
            />
            {/* After a session ends the backend keeps the duration for display, so the
                label says which recording the number belongs to instead of looking live. */}
            <Stat
              label={recording ? "Elapsed" : "Last recording"}
              testId="macro-recorder-timer"
              value={formatDuration(recorder.elapsedMs)}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={startRecording}
              disabled={recording || pendingRecording || busy || playing}
              data-testid="macro-record"
              aria-describedby={playing ? "macro-record-blocked" : undefined}
              title={
                playing
                  ? "Stop macro playback before recording"
                  : "Start recording input"
              }
              className="hud-button hud-button--primary"
            >
              <Circle size={14} aria-hidden="true" /> Record
            </button>
            <button
              type="button"
              onClick={stopRecording}
              disabled={!recording}
              data-testid="macro-stop-record"
              className="hud-button hud-button--danger"
            >
              <Square size={14} aria-hidden="true" /> Stop recording
            </button>
            {pendingRecording && (
              <button
                type="button"
                onClick={claimRecording}
                data-testid="macro-claim"
                className="hud-button hud-button--success"
              >
                Review {recorder.events} events
              </button>
            )}
            {(pendingRecording || recorder.state === "failed") && (
              <button
                type="button"
                onClick={discardRecording}
                data-testid="macro-discard-recording"
                className="hud-button hud-button--ghost"
              >
                Discard
              </button>
            )}
          </div>
        </div>

        {playing && (
          <p
            className="text-xs text-warn"
            id="macro-record-blocked"
            data-testid="macro-record-blocked"
          >
            Recording is unavailable while macro playback is {playback.state}.
            Stop playback first: a recording and a playback cannot use input at
            the same time.
          </p>
        )}

        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={recordKeys}
            disabled={recording}
            onChange={(e) => setRecordKeys(e.target.checked)}
            data-testid="macro-record-keys"
            className="h-4 w-4 accent-[var(--color-primary)]"
          />
          Record keyboard input
        </label>

        <label className="flex w-fit flex-wrap items-center gap-2 text-sm">
          <span className="hud-field-label">Coordinate space</span>
          <select
            value={coordinateMode}
            disabled={recording}
            onChange={(e) =>
              setCoordinateMode(e.target.value as CoordinateMode)
            }
            data-testid="macro-coordinate-mode"
            className="hud-input w-auto"
            aria-label="Recording coordinate space"
          >
            <option value="screen">Screen absolute</option>
            <option value="window">Window client relative</option>
          </select>
        </label>
        {coordinateMode === "window" && <TargetWindowStatus />}
        <p className="hud-hint">
          Window client records offsets inside the locked target. Replay
          resolves them against the window's current position; screen absolute
          keeps the legacy physical-pixel behavior.
        </p>

        {!recordKeys && (
          <p className="text-xs text-warn" role="note">
            Keyboard recording is off: only mouse events are captured. Use this
            for anything that might involve a password field.
          </p>
        )}
        {recorder.state === "failed" && recorder.message && (
          <p
            className="text-sm text-danger"
            data-testid="macro-recorder-message"
          >
            {recorder.message}
          </p>
        )}
        {recorder.dropped > 0 && (
          <p className="text-sm text-warn" data-testid="macro-recorder-dropped">
            {recorder.dropped} events were dropped because the recorder could
            not keep up. This recording is incomplete; re-record it.
          </p>
        )}
        {dirty && (
          <p className="text-xs text-warn" data-testid="macro-dirty">
            Unsaved changes in the editor.
          </p>
        )}
      </section>

      {/* ------------------------------------------------------------- playback */}
      <section
        className="system-panel flex flex-col gap-4 p-5"
        aria-label="Playback"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <PanelHeader label="Playback" chip="PLY" />
            <p
              className="mt-1 flex items-center gap-2 text-lg font-semibold"
              role="status"
              data-testid="macro-playback-state"
              data-state={playback.state}
            >
              <span
                className={`inline-block h-2.5 w-2.5 rounded-full ${
                  playback.state === "running"
                    ? "bg-success shadow-[0_0_8px_var(--color-success)]"
                    : playback.state === "paused"
                      ? "bg-warn"
                      : "bg-muted"
                }`}
                aria-hidden="true"
              />
              {playbackLabel(playback.state)}
            </p>
          </div>
          <div className="flex gap-6 text-sm">
            <Stat
              label="Event"
              testId="macro-play-position"
              value={statsLabel}
            />
            <Stat
              label="Repeat"
              testId="macro-play-repeat-index"
              value={
                playback.state === "idle"
                  ? "—"
                  : `${playback.progress.repeat} / ${playback.progress.repeatCount}`
              }
            />
            <Stat
              label="Sent"
              testId="macro-play-sent"
              value={playback.stats.sent}
            />
            <Stat
              label="Failed"
              testId="macro-play-failed"
              value={playback.stats.failed}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={playDraft}
              disabled={!draft || !!problem || recording || playing || busy}
              data-testid="macro-play"
              className="hud-button hud-button--primary"
            >
              <Play size={16} aria-hidden="true" /> Play
            </button>
            <button
              type="button"
              onClick={pausePlayback}
              disabled={playback.state !== "running"}
              data-testid="macro-pause"
              className="hud-button hud-button--outline"
            >
              <Pause size={16} aria-hidden="true" /> Pause
            </button>
            <button
              type="button"
              onClick={resumePlayback}
              disabled={playback.state !== "paused"}
              data-testid="macro-resume"
              className="hud-button hud-button--success"
            >
              <Play size={16} aria-hidden="true" /> Resume
            </button>
            <button
              type="button"
              onClick={stopPlayback}
              disabled={!playing}
              data-testid="macro-stop-playback"
              className="hud-button hud-button--danger"
            >
              <Square size={16} aria-hidden="true" /> Stop
            </button>
          </div>
        </div>

        {playback.state === "error" && playback.message && (
          <p
            className="text-sm text-danger"
            data-testid="macro-playback-message"
          >
            {playback.message}
          </p>
        )}

        <PanelHeader label="Playback settings" chip="CFG" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field
            label="Speed"
            hint={`${MIN_SPEED}× to ${MAX_SPEED}× real time.`}
          >
            <NumberInput
              label="Playback speed"
              testId="macro-play-speed"
              value={speed}
              step={0.1}
              min={MIN_SPEED}
              max={MAX_SPEED}
              disabled={playing}
              onChange={setSpeed}
            />
          </Field>
          <Field label="Repeats" hint={`1 to ${MAX_REPEAT} times.`}>
            <NumberInput
              label="Repeat count"
              testId="macro-play-repeat"
              value={repeat}
              step={1}
              min={1}
              max={MAX_REPEAT}
              disabled={playing}
              onChange={setRepeat}
            />
          </Field>
          <Field label="Start delay" hint={`Up to ${MAX_START_DELAY_MS} ms.`}>
            <NumberInput
              label="Start delay in milliseconds"
              testId="macro-play-delay"
              value={startDelay}
              step={100}
              min={0}
              max={MAX_START_DELAY_MS}
              disabled={playing}
              onChange={setStartDelay}
            />
          </Field>
        </div>
        <p className="text-xs text-muted">
          Waits are relative to the recorded timing and scale with speed. Pause
          takes effect between events. Windows input timing is not hard real
          time.
        </p>
      </section>

      {/* --------------------------------------------------------------- editor */}
      <section
        className="system-panel flex flex-col gap-4 p-5"
        aria-label="Macro editor"
      >
        <PanelHeader label="Macro editor" chip="EDT" />
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm">
            <span className="font-medium">Macro name</span>
            <input
              aria-label="Macro name"
              data-testid="macro-name"
              value={draft?.name ?? ""}
              disabled={!draft || playing}
              onChange={(e) =>
                draft && setDraft({ ...draft, name: e.target.value })
              }
              placeholder="Record or create a macro first"
              className="hud-input"
            />
          </label>
          <button
            type="button"
            onClick={saveDraft}
            disabled={!draft || !dirty || !!problem || busy || playing}
            data-testid="macro-save"
            className="hud-button hud-button--primary"
          >
            <Save size={16} aria-hidden="true" /> Save
          </button>
          <button
            type="button"
            onClick={newDraft}
            disabled={playing || recording}
            data-testid="macro-new"
            className="hud-button hud-button--outline"
          >
            <FilePlus size={16} aria-hidden="true" /> New
          </button>
          <button
            type="button"
            onClick={repair}
            disabled={!draft || !problem || playing}
            data-testid="macro-repair"
            className="hud-button hud-button--warn"
          >
            <Wrench size={16} aria-hidden="true" /> Repair sequence
          </button>
        </div>

        {problem && draft && (
          <p
            role="note"
            data-testid="macro-validation"
            className="hud-alert hud-alert--warn"
          >
            {problem} Playback is blocked until this is fixed.
          </p>
        )}
        {!draft && (
          <p
            className="hud-subpanel text-sm text-muted"
            data-testid="macro-empty-editor"
          >
            No macro in the editor. Record one, open a saved macro, or create a
            new one.
          </p>
        )}
        <p className="text-xs text-muted">
          Shortcuts: {settings.toggleRecordingShortcut} starts or stops
          recording, {settings.togglePlaybackShortcut} plays the selected macro,{" "}
          {settings.emergencyStopShortcut} stops everything.
        </p>
      </section>

      <MacroTimeline
        events={draft?.events ?? []}
        disabled={!draft || playing}
        selected={selected}
        onSelect={setSelected}
        onChange={setEvents}
      />

      <MacroLibrary
        summaries={library}
        activeId={draft?.id ?? null}
        disabled={playing}
        onOpen={(id) => void openMacro(id)}
        onRenamed={() => void loadLibrary()}
        onDeleted={() => void loadLibrary()}
        onImported={importMacro}
      />

      <section
        className="system-panel flex flex-col gap-2 p-5"
        aria-label="Privacy"
      >
        <PanelHeader label="Recording privacy" chip="PRV" />
        <p className="text-sm text-muted">
          While recording, every key and click is captured until you stop.
          Recordings are held in memory until you save them, are never sent
          anywhere, and are never saved automatically. The app cannot reliably
          tell a password field from any other field, so turn keyboard recording
          off for anything sensitive.
        </p>
      </section>
    </div>
  );
}

function recorderLabel(state: string): string {
  switch (state) {
    case "preparing":
      return "Preparing…";
    case "recording":
      return "Recording";
    case "stopping":
      return "Stopping…";
    case "ready":
      return "Ready to review";
    case "failed":
      return "Failed";
    default:
      return "Idle";
  }
}

function playbackLabel(state: string): string {
  switch (state) {
    case "running":
      return "Playing";
    case "paused":
      return "Paused";
    case "stopping":
      return "Stopping…";
    case "finished":
      return "Finished";
    case "stopped":
      return "Stopped";
    case "error":
      return "Error";
    default:
      return "Idle";
  }
}

function Stat({
  label,
  testId,
  value,
}: {
  label: string;
  testId: string;
  value: number | string;
}) {
  return (
    <div>
      <p className="hud-label" data-testid={`${testId}-label`}>
        {label}
      </p>
      <p className="hud-value text-lg font-semibold" data-testid={testId}>
        {value}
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
  label,
  testId,
  value,
  step,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  testId: string;
  value: number;
  step: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      data-testid={testId}
      value={Number.isNaN(value) ? "" : value}
      step={step}
      min={min}
      max={max}
      disabled={disabled}
      onChange={(e) =>
        onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))
      }
      className="hud-input hud-input--number"
    />
  );
}
