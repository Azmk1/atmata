import { useState } from "react";
import {
  AlertTriangle,
  Circle,
  Clock,
  FilePlus,
  GitBranch,
  Keyboard,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  Repeat,
  Save,
  Square,
  Variable,
} from "lucide-react";
import { useWorkflowEditor } from "../hooks/useWorkflowEditor";
import { WorkflowCanvas } from "../components/workflow/WorkflowCanvas";
import { WorkflowInspector } from "../components/workflow/WorkflowInspector";
import { WorkflowLibraryPanel } from "../components/workflow/WorkflowLibraryPanel";
import { WorkflowVariablesPanel } from "../components/workflow/WorkflowVariablesPanel";
import {
  formatValue,
  MAX_SPEED,
  MIN_SPEED,
  NODE_LABELS,
  nodeTitleFromEditor,
} from "../lib/workflow";
import { ShortcutHints } from "../components/ShortcutHints";
import type {
  AppSettings,
  WorkflowNodeType,
  WorkflowPort,
  WorkflowStatus,
} from "../lib/types";

const PALETTE: { type: WorkflowNodeType; icon: typeof Circle }[] = [
  { type: "mouseClick", icon: MousePointerClick },
  { type: "keyPress", icon: Keyboard },
  { type: "delay", icon: Clock },
  { type: "runMacro", icon: Play },
  { type: "setVariable", icon: Variable },
  { type: "incrementVariable", icon: Plus },
  { type: "condition", icon: GitBranch },
  { type: "loop", icon: Repeat },
];

/// The visual workflow builder. Every action goes through `useWorkflowEditor`, which
/// mirrors the backend's rules; the backend stays authoritative and re-validates
/// before anything runs.
export function WorkflowBuilderPage({ settings }: { settings?: AppSettings }) {
  const editor = useWorkflowEditor();
  const [showHelp, setShowHelp] = useState(false);

  const status = editor.status;
  const activeNodeId =
    status.state === "running" || status.state === "stopping"
      ? status.progress.nodeId
      : null;
  const activeNode =
    editor.nodes.find((node) => node.id === activeNodeId) ?? null;
  const editable = !editor.running && !editor.busy;
  const branchValue = status.progress.branch;
  const branchPort: WorkflowPort | null =
    branchValue === "true" ||
    branchValue === "false" ||
    branchValue === "body" ||
    branchValue === "exit"
      ? branchValue
      : null;
  const activeBranch =
    status.progress.branchSource && branchPort
      ? { source: status.progress.branchSource, port: branchPort }
      : null;
  const liveVariables = status.progress.variables ?? {};

  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-3 min-[1400px]:gap-5">
      <header>
        <p className="hud-label text-arcane">
          Workflow Builder · Typed variables · Bounded branches and loops
        </p>
        <h2 className="mt-1 text-2xl font-semibold tracking-wide">
          Build, connect and run
        </h2>
        <p className="mt-1 hidden text-sm text-muted min-[1400px]:block">
          Connect named ports to build a deterministic program. One tool owns
          input at a time, and the emergency stop releases everything.
        </p>
        {settings && (
          <div className="mt-3">
            <ShortcutHints
              settings={settings}
              start="startWorkflowShortcut"
              stop="stopWorkflowShortcut"
              toggle="toggleWorkflowShortcut"
            />
          </div>
        )}
      </header>

      {editor.error && (
        <div
          role="alert"
          data-testid="wf-error"
          className="flex items-start gap-2 rounded-lg border border-danger/50 bg-danger/10 p-3 text-sm text-danger"
        >
          <AlertTriangle
            size={16}
            className="mt-0.5 shrink-0"
            aria-hidden="true"
          />
          <span>{editor.error.message}</span>
        </div>
      )}
      {editor.notice && (
        <p
          data-testid="wf-notice"
          className="rounded-lg border border-success/40 bg-success/10 p-3 text-sm text-success"
        >
          {editor.notice}
        </p>
      )}

      <section
        className="system-panel flex flex-wrap items-center justify-between gap-3 p-3 min-[1400px]:gap-4 min-[1400px]:p-4"
        aria-label="Workflow status"
      >
        <div>
          <p className="hud-label">Runner</p>
          <p
            className="mt-1 flex items-center gap-2 text-base font-semibold min-[1400px]:text-lg"
            role="status"
            data-testid="wf-status"
            data-state={status.state}
          >
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${
                status.state === "running"
                  ? "animate-pulse bg-success shadow-[0_0_8px_var(--color-success)]"
                  : status.state === "failed"
                    ? "bg-danger"
                    : status.state === "completed"
                      ? "bg-arcane"
                      : "bg-muted"
              }`}
              aria-hidden="true"
            />
            {runLabel(status)}
          </p>
          <p className="mt-1 text-xs text-muted">
            {status.workflowName
              ? `Workflow: ${status.workflowName}`
              : "No workflow has run yet."}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-sm">
          <div>
            <p className="hud-label">Progress</p>
            <p
              className="hud-value text-base font-semibold min-[1400px]:text-lg"
              data-testid="wf-progress"
            >
              {progressLabel(status)}
            </p>
          </div>
          <div>
            <p className="hud-label">Step</p>
            <p
              className="hud-value text-base font-semibold"
              data-testid="wf-step"
            >
              {status.progress.step ?? 0}
              <span className="text-xs font-normal text-muted">
                {" / "}
                {status.progress.maxSteps ?? "—"}
              </span>
            </p>
          </div>
          <div>
            <p className="hud-label">Current node</p>
            <p
              className="hud-value max-w-[16rem] truncate text-base font-semibold min-[1400px]:text-lg"
              data-testid="wf-active-node"
              title={activeNode ? nodeTitleFromEditor(activeNode) : undefined}
            >
              {activeNode ? NODE_LABELS[activeNode.kind.type] : "—"}
            </p>
          </div>
          <div>
            <p className="hud-label">Loop / branch</p>
            <p
              className="hud-value text-sm font-medium"
              data-testid="wf-loop-branch"
            >
              {status.progress.loopId
                ? `${status.progress.loopId} #${status.progress.loopIteration ?? 0}`
                : "—"}
              {status.progress.branch ? ` · ${status.progress.branch}` : ""}
            </p>
          </div>
          <div>
            <p className="hud-label">Elapsed</p>
            <p
              className="hud-value text-sm font-medium"
              data-testid="wf-elapsed"
            >
              {formatElapsed(status.progress.elapsedMs ?? 0)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void editor.run()}
            disabled={editor.running || editor.busy || editor.meta === null}
            data-testid="wf-run"
            className="focus-ring inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-bg hover:bg-primary/85 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play size={15} aria-hidden="true" /> Run
          </button>
          <button
            type="button"
            onClick={() => (status.paused ? editor.resume() : editor.pause())}
            disabled={!editor.running || status.state === "stopping"}
            data-testid={status.paused ? "wf-resume" : "wf-pause"}
            className="focus-ring inline-flex items-center gap-2 rounded-lg border border-arcane/50 px-4 py-2 text-sm text-arcane hover:bg-arcane/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {status.paused ? (
              <>
                <Play size={15} aria-hidden="true" /> Resume
              </>
            ) : (
              <>
                <Pause size={15} aria-hidden="true" /> Pause
              </>
            )}
          </button>
          <button
            type="button"
            onClick={editor.stop}
            disabled={!editor.running}
            data-testid="wf-stop"
            className="focus-ring inline-flex items-center gap-2 rounded-lg border border-danger/60 px-4 py-2 text-sm font-medium text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Square size={14} aria-hidden="true" /> Stop
          </button>
        </div>

        {status.message && (
          <p
            className="w-full text-sm text-danger"
            data-testid="wf-status-message"
          >
            {status.message}
          </p>
        )}
        {Object.keys(liveVariables).length > 0 && (
          <div className="w-full border-t border-primary/15 pt-2">
            <p className="hud-label">Live variables</p>
            <div
              className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs"
              data-testid="wf-live-variables"
            >
              {Object.entries(liveVariables).map(([name, value]) => (
                <span key={name}>
                  <span className="text-muted">{name} = </span>
                  <span className="font-medium text-primary">
                    {formatValue(value)}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
        {status.progress.trace && status.progress.trace.length > 0 && (
          <details className="w-full border-t border-primary/15 pt-2 text-xs">
            <summary className="cursor-pointer text-muted hover:text-text">
              Execution trace ({status.progress.trace.length})
            </summary>
            <ol className="mt-1 max-h-32 overflow-auto font-mono text-[0.65rem] text-muted">
              {status.progress.trace.map((entry, index) => (
                <li key={`${entry.step}-${entry.nodeId}-${index}`}>
                  {entry.step} · {entry.action} · {entry.event}
                </li>
              ))}
            </ol>
          </details>
        )}
      </section>

      {/* Three columns need a wide window: below 1400 px they leave the toolbar too
          narrow and push the canvas past the fold, so those sizes show the canvas first. */}
      <div className="grid gap-4 min-[1400px]:grid-cols-[15rem_minmax(0,1fr)_19rem]">
        {/* When stacked, the canvas goes first and the library right after it: a
            saved-workflow list above the graph pushes the canvas out of reach. */}
        <div className="order-2 min-w-0 min-[1400px]:order-1">
          <WorkflowLibraryPanel
            summaries={editor.library}
            activeId={editor.meta?.id ?? null}
            disabled={editor.running || editor.busy}
            onOpen={(id) => void editor.open(id)}
            onRename={editor.rename}
            onDuplicate={editor.duplicate}
            onDelete={editor.remove}
            onExport={editor.exportJson}
            onImport={editor.importJson}
          />
        </div>

        <div className="order-1 flex min-w-0 flex-col gap-3 min-[1400px]:order-2">
          <section
            className="system-panel flex flex-col gap-2 p-3 min-[1400px]:gap-3 min-[1400px]:p-4"
            aria-label="Workflow toolbar"
          >
            <div className="flex flex-wrap items-end gap-3">
              <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-sm">
                <span className="font-medium">Workflow name</span>
                <input
                  value={editor.name}
                  disabled={!editable}
                  maxLength={80}
                  onChange={(e) => editor.setName(e.target.value)}
                  data-testid="wf-name"
                  className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
                />
              </label>
              <button
                type="button"
                onClick={() => void editor.createNew()}
                disabled={editor.busy}
                data-testid="wf-new"
                className="focus-ring inline-flex items-center gap-2 rounded-lg border border-primary/40 px-3 py-2 text-sm hover:bg-primary/10 disabled:opacity-40"
              >
                <FilePlus size={15} aria-hidden="true" /> New
              </button>
              <button
                type="button"
                onClick={() => void editor.save()}
                disabled={!editable || editor.meta === null}
                data-testid="wf-save"
                className="focus-ring inline-flex items-center gap-2 rounded-lg border border-success/60 px-3 py-2 text-sm text-success hover:bg-success/10 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Save size={15} aria-hidden="true" /> Save
              </button>
              <button
                type="button"
                onClick={() => setShowHelp((open) => !open)}
                className="focus-ring rounded-lg px-3 py-2 text-sm text-muted hover:text-text"
                aria-expanded={showHelp}
              >
                Limits
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
              <span data-testid="wf-workflow-id" className="text-muted">
                {editor.meta ? `id ${editor.meta.id}` : "No workflow open"}
              </span>
              {editor.dirty && (
                <span className="text-warn" data-testid="wf-dirty">
                  Unsaved changes
                </span>
              )}
              {editor.meta && !editor.dirty && (
                <span className="text-success" data-testid="wf-clean">
                  Saved
                </span>
              )}
            </div>

            {showHelp && (
              <p className="text-xs text-muted" data-testid="wf-limits">
                Up to 200 nodes, one Start and one End, named Next/True/False/
                Body/Exit ports, up to 16 typed variables, 1000 loop iterations,
                100000 steps and one hour per run. Delays are up to ten minutes
                each and one hour in total. Playback speed {MIN_SPEED}×–
                {MAX_SPEED}×, repeats up to 1000. Windows input timing is not
                hard real-time and fixed coordinates hit whatever is at that
                point.
              </p>
            )}

            {editor.meta === null ? (
              <p className="text-sm text-muted" data-testid="wf-no-workflow">
                {" "}
                Create a workflow to start building. “New” adds a Start and an
                End; drag from Start’s dot to the first node and on to End.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="hud-label mr-1">Insert</span>
                {PALETTE.map(({ type, icon: Icon }) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => editor.addNode(type)}
                    disabled={!editable}
                    data-testid={`wf-add-${type}`}
                    className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-primary/30 px-2.5 py-1.5 text-xs hover:bg-primary/10 disabled:opacity-40"
                  >
                    <Icon size={13} aria-hidden="true" />
                    {NODE_LABELS[type]}
                  </button>
                ))}
                <span className="text-xs text-muted">
                  Then drag from an output dot to the next input dot.
                </span>
              </div>
            )}
          </section>

          {editor.meta === null ? (
            <div
              className="flex h-[420px] items-center justify-center rounded-xl border border-primary/20 bg-bg/40 text-sm text-muted"
              data-testid="wf-canvas-empty"
            >
              Nothing to draw yet.
            </div>
          ) : (
            // A new document needs a fresh flow surface: React Flow keeps the previous
            // viewport and can hide nodes outside it before they are measured.
            <WorkflowCanvas
              key={editor.meta.id}
              nodes={editor.nodes}
              edges={editor.edges}
              selectedId={editor.selected}
              activeNodeId={activeNodeId}
              activeBranch={activeBranch}
              activeLoopIteration={status.progress.loopIteration ?? null}
              problemNodeId={editor.problemNodeId}
              disabled={!editable}
              onSelect={editor.select}
              onMove={editor.moveNode}
              onConnect={editor.connect}
              onDeleteNode={editor.removeNode}
              onDeleteEdge={editor.removeEdge}
            />
          )}
        </div>

        <div className="order-3 flex min-w-0 flex-col gap-3">
          <WorkflowVariablesPanel
            variables={editor.variables}
            disabled={!editable}
            onAdd={editor.addVariable}
            onUpdate={editor.updateVariable}
            onRemove={editor.removeVariable}
          />
          <WorkflowInspector
            node={editor.selectedNode}
            macros={editor.macros}
            variables={editor.variables}
            problem={
              editor.error && editor.problemNodeId === editor.selected
                ? editor.error
                : null
            }
            disabled={!editable}
            onChange={(kind) => {
              if (editor.selected) editor.updateNodeKind(editor.selected, kind);
            }}
            onLabel={(label) => {
              if (editor.selected)
                editor.updateNodeLabel(editor.selected, label);
            }}
            onDelete={() => {
              if (editor.selected) editor.removeNode(editor.selected);
            }}
          />
        </div>
      </div>

      <section
        className="system-panel p-4 text-xs text-muted"
        aria-label="Safety"
      >
        <p className="hud-label text-arcane">Input safety</p>
        <p className="mt-1">
          A running workflow holds the shared input lease, so the Auto Clicker,
          Key Presser, Macro Recorder and macro playback are refused until it
          finishes. Stop releases every key and mouse button the run pressed.
          The workflow emergency stop is the same global shortcut used by the
          other tools.
        </p>
      </section>
    </div>
  );
}

function runLabel(status: WorkflowStatus): string {
  if (status.state === "running") return status.paused ? "Paused" : "Running";
  switch (status.state) {
    case "stopping":
      return "Stopping…";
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

function progressLabel(status: WorkflowStatus): string {
  const { completed, step, total } = status.progress;
  if (status.state === "idle") return "—";
  const action = `${completed} action${completed === 1 ? "" : "s"}`;
  if (status.state === "running" || status.state === "stopping") {
    return total === 0 ? "No actions" : `${action} · ${total} nodes`;
  }
  return `${action} · ${step ?? 0} steps`;
}

function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes > 0
    ? `${minutes}m ${seconds % 60}s`
    : `${seconds}.${Math.floor((ms % 1000) / 100)}s`;
}
