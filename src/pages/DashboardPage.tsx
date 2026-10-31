import {
  MousePointerClick,
  Keyboard,
  Circle,
  Workflow,
  ArrowRight,
  History,
} from "lucide-react";
import type { PageId } from "../App";
import {
  useClickerStatus,
  useKeyPresserStatus,
  useRecorderStatus,
  useMacroPlaybackStatus,
  useWorkflowStatus,
  isActive,
  isRecording,
  isPlaying,
} from "../hooks/useClickerStatus";
import { statusLabel } from "../lib/status";
import { api } from "../lib/api";
import { EmptyState } from "../components/hud";

interface Props {
  onOpen: (page: PageId) => void;
}

export function DashboardPage({ onOpen }: Props) {
  const status = useClickerStatus();
  const keyStatus = useKeyPresserStatus();
  const recorderStatus = useRecorderStatus();
  const playbackStatus = useMacroPlaybackStatus();
  const workflowStatus = useWorkflowStatus();
  const workflowActive =
    workflowStatus.state === "running" || workflowStatus.state === "stopping";
  const anyActive =
    isActive(status) ||
    isActive(keyStatus) ||
    isRecording(recorderStatus) ||
    isPlaying(playbackStatus) ||
    workflowActive;

  const stopAll = () => {
    void api.clickerStop();
    void api.keyPresserStop();
    void api.macroStopPlayback();
    void api.recorderStop();
    void api.workflowStop();
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      {" "}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="hud-label text-arcane">
            Dashboard · Deterministic · Local
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-wide">
            Automation overview
          </h2>
          <p className="mt-1 text-sm text-muted">
            Everything runs only when you start it. Nothing starts automatically
            when the app opens.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-[0.62rem] uppercase tracking-[0.18em] ${
              anyActive
                ? "border-success/60 bg-success/10 text-success"
                : "border-primary/40 bg-primary/5 text-arcane"
            }`}
            data-testid="dashboard-active"
          >
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 rounded-full ${
                anyActive
                  ? "bg-success shadow-[0_0_6px_var(--color-success)]"
                  : "bg-arcane shadow-[0_0_6px_var(--color-arcane)]"
              }`}
            />
            {anyActive ? "Active" : "Ready"}
          </span>
          {anyActive && (
            <button
              type="button"
              onClick={stopAll}
              data-testid="dashboard-emergency-stop"
              className="hud-button hud-button--danger hud-button--sm"
            >
              Stop all
            </button>
          )}
        </div>
      </header>
      <section className="system-panel grid gap-4 p-5 md:grid-cols-[1fr_auto] md:items-center">
        {" "}
        <div>
          <div className="flex items-center gap-2">
            <h3 className="hud-label">Auto Clicker status</h3>
            <span className="hud-chip inline-flex items-center">CLK</span>
          </div>
          <p
            className="mt-1 flex items-center gap-2 text-lg font-semibold"
            role="status"
          >
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${
                status.state === "running"
                  ? "bg-success shadow-[0_0_8px_var(--color-success)]"
                  : "bg-muted"
              }`}
              aria-hidden="true"
            />
            {statusLabel(status)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpen("autoClicker")}
          className="hud-button hud-button--primary"
        >
          Open Auto Clicker <ArrowRight size={16} aria-hidden="true" />
        </button>
      </section>
      <section aria-label="Features" className="grid gap-4 md:grid-cols-2">
        <FeatureCard
          icon={MousePointerClick}
          title="Auto Clicker"
          body="Repeat mouse clicks at a set interval, from the cursor position or fixed coordinates."
          available
          onOpen={() => onOpen("autoClicker")}
        />
        <FeatureCard
          icon={Keyboard}
          title="Key Presser"
          body={`Repeat key presses. Status: ${statusLabel(keyStatus)}.`}
          available
          onOpen={() => onOpen("keyPresser")}
        />
        <FeatureCard
          icon={Circle}
          title="Macro Recorder"
          body={`Record, edit and replay input. Recorder: ${recorderLabel(recorderStatus.state)}. Playback: ${playbackLabel(playbackStatus.state)}.`}
          available
          onOpen={() => onOpen("macroRecorder")}
        />
        <FeatureCard
          icon={Workflow}
          title="Workflows"
          body={`Build a graph of clicks, keys and variables. Status: ${workflowLabel(workflowStatus.state, workflowStatus.paused)}.`}
          available
          onOpen={() => onOpen("workflows")}
        />
      </section>
      <section
        className="system-panel grid gap-4 p-5 sm:grid-cols-2"
        aria-label="Macro status"
      >
        <div>
          <div className="flex items-center gap-2">
            <h3 className="hud-label">Macro recorder</h3>
            <span className="hud-chip inline-flex items-center">MAC</span>
          </div>
          <p
            className="mt-1 text-lg font-semibold"
            data-testid="dashboard-recorder-state"
            data-state={recorderStatus.state}
          >
            {recorderLabel(recorderStatus.state)}
          </p>
          {recorderStatus.state === "recording" && (
            <p className="text-xs text-muted">
              {recorderStatus.events} events captured. Stop with the recording
              shortcut or the Macro Recorder page.
            </p>
          )}
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h3 className="hud-label">Macro playback</h3>
            <span className="hud-chip inline-flex items-center">PLY</span>
          </div>
          <p
            className="mt-1 text-lg font-semibold"
            data-testid="dashboard-playback-state"
            data-state={playbackStatus.state}
          >
            {playbackLabel(playbackStatus.state)}
          </p>
          {playbackStatus.state !== "idle" && (
            <p className="text-xs text-muted">
              Event {playbackStatus.progress.index + 1} of{" "}
              {playbackStatus.progress.eventCount} · repeat{" "}
              {playbackStatus.progress.repeat} of{" "}
              {playbackStatus.progress.repeatCount}
            </p>
          )}
        </div>
      </section>
      <section
        className="system-panel grid gap-4 p-5 sm:grid-cols-[1fr_auto] sm:items-center"
        aria-label="Workflow status"
      >
        <div>
          <div className="flex items-center gap-2">
            <h3 className="hud-label">Workflow runner</h3>
            <span className="hud-chip inline-flex items-center">WFL</span>
          </div>
          <p
            className="mt-1 text-lg font-semibold"
            data-testid="dashboard-workflow-state"
            data-state={workflowStatus.state}
          >
            {workflowLabel(workflowStatus.state, workflowStatus.paused)}
          </p>
          <p className="text-xs text-muted">
            {workflowStatus.workflowName
              ? `${workflowStatus.workflowName} · ${
                  workflowActive || workflowStatus.state !== "idle"
                    ? `${workflowStatus.progress.completed} of ${workflowStatus.progress.total} nodes`
                    : "ready"
                }`
              : "No workflow has run yet."}
          </p>
          {workflowStatus.message && (
            <p
              className="mt-1 text-sm text-danger"
              data-testid="dashboard-workflow-message"
            >
              {workflowStatus.message}
            </p>
          )}
        </div>
        <div className="flex gap-2">
          {workflowActive && (
            <button
              type="button"
              onClick={() => void api.workflowStop()}
              data-testid="dashboard-workflow-stop"
              className="hud-button hud-button--danger hud-button--sm"
            >
              Stop workflow
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpen("workflows")}
            className="hud-button hud-button--outline hud-button--sm"
          >
            Open builder
          </button>
        </div>
      </section>
      <section className="system-panel p-5">
        <div className="flex items-center gap-2">
          <h3 className="hud-label">Recent activity</h3>
          <span className="hud-chip inline-flex items-center">LOG</span>
        </div>
        <EmptyState
          icon={History}
          title="No activity recorded"
          body="This build keeps no session history. Live counters stay on the Auto Clicker, Key Presser and Macro Recorder pages."
        />
      </section>
    </div>
  );
}

function workflowLabel(state: string, paused: boolean): string {
  switch (state) {
    case "running":
      return paused ? "Paused" : "Running";
    case "stopping":
      return "Stopping";
    case "completed":
      return "Completed";
    case "stopped":
      return "Stopped";
    case "failed":
      return "Failed";
    default:
      return "Idle";
  }
}

function recorderLabel(state: string): string {
  switch (state) {
    case "preparing":
      return "Preparing";
    case "recording":
      return "Recording";
    case "stopping":
      return "Stopping";
    case "ready":
      return "Recording ready to review";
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
      return "Stopping";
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

function FeatureCard({
  icon: Icon,
  title,
  body,
  available,
  onOpen,
}: {
  icon: typeof MousePointerClick;
  title: string;
  body: string;
  available: boolean;
  onOpen?: () => void;
}) {
  return (
    <article className="system-panel flex flex-col gap-2 p-5">
      <div className="flex items-center justify-between">
        <Icon size={20} className="text-arcane" aria-hidden="true" />
        {available ? (
          <span className="hud-chip inline-flex items-center text-success">
            Available
          </span>
        ) : (
          <span className="hud-chip inline-flex items-center">Coming soon</span>
        )}
      </div>
      <h3 className="font-semibold">{title}</h3>
      <p className="text-sm text-muted">{body}</p>
      {available && onOpen && (
        <button
          type="button"
          onClick={onOpen}
          className="focus-ring mt-auto self-start text-sm text-arcane hover:underline"
        >
          Open →
        </button>
      )}
    </article>
  );
}
