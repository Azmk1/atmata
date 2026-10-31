export type MouseButton = "left" | "right" | "middle";
export type RepeatMode = "count" | "continuous";
/// `screen` is the legacy physical-desktop space; `window` is relative to the
/// selected target's client-area origin.
export type CoordinateMode = "screen" | "window";
export type PositionMode = "current" | "fixed" | "window";

export interface ClickerConfig {
  button: MouseButton;
  intervalMs: number;
  repeatMode: RepeatMode;
  repeatCount: number;
  startDelayMs: number;
  positionMode: PositionMode;
  x: number;
  y: number;
}

export interface RunStats {
  successfulClicks: number;
  failedClicks: number;
}

export type ClickerStatus =
  | { state: "idle" }
  | { state: "running" }
  | { state: "stopping" }
  | { state: "finished"; stats: RunStats }
  | { state: "stopped"; stats: RunStats }
  | { state: "error"; stats: RunStats; message: string };

export interface PressConfig {
  combo: string;
  holdMs: number;
  intervalMs: number;
  startDelayMs: number;
  continuous: boolean;
  repeatCount: number;
}

/// Empty string means the action has no global shortcut.
export interface AppSettings {
  schemaVersion: number;
  clicker: ClickerConfig;
  keyPresser: PressConfig;
  emergencyStopShortcut: string;
  startAutoClickerShortcut: string;
  stopAutoClickerShortcut: string;
  toggleAutoClickerShortcut: string;
  startKeyPresserShortcut: string;
  stopKeyPresserShortcut: string;
  toggleKeyPresserShortcut: string;
  toggleRecordingShortcut: string;
  startPlaybackShortcut: string;
  stopPlaybackShortcut: string;
  togglePlaybackShortcut: string;
  startWorkflowShortcut: string;
  stopWorkflowShortcut: string;
  toggleWorkflowShortcut: string;
  /// Saved ids a macro/workflow shortcut may start. Never a name.
  hotkeyMacroId: string | null;
  hotkeyWorkflowId: string | null;
  reducedMotion: boolean;
}

// ------------------------------------------------------------- input safety

export interface WindowTarget {
  hwnd: number;
  pid: number;
  processName: string;
  title: string;
  foreground: boolean;
  available: boolean;
}

export interface SafetyStatus {
  locked: boolean;
  target: WindowTarget | null;
  error: string | null;
}

export type HotkeyAction =
  | "emergencyStop"
  | "startAutoClicker"
  | "stopAutoClicker"
  | "toggleAutoClicker"
  | "startKeyPresser"
  | "stopKeyPresser"
  | "toggleKeyPresser"
  | "toggleRecording"
  | "startPlayback"
  | "stopPlayback"
  | "togglePlayback"
  | "startWorkflow"
  | "stopWorkflow"
  | "toggleWorkflow";

// ------------------------------------------------------------------ macros

/// One recorded or edited action. Mirrors `macros::model::EventKind` in Rust: the
/// event type and its fields sit side by side in the file, which is why this is a
/// discriminated union on `type` rather than a nested object.
export type MacroEvent =
  | {
      delayMs: number;
      type: "mouseMove";
      /// Missing in documents written before window-relative macros existed.
      mode?: CoordinateMode;
      x: number;
      y: number;
      label?: string;
    }
  | {
      delayMs: number;
      type: "mouseDown" | "mouseUp";
      button: MouseButton;
      label?: string;
    }
  | { delayMs: number; type: "keyDown" | "keyUp"; key: string; label?: string };

export interface MacroDocument {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: string;
  modifiedAt: string;
  events: MacroEvent[];
}

export interface MacroSummary {
  id: string;
  name: string;
  eventCount: number;
  durationMs: number;
  modifiedAt: string;
}

export type RecorderState =
  "idle" | "preparing" | "recording" | "stopping" | "ready" | "failed";

export interface RecorderStatus {
  state: RecorderState;
  events: number;
  elapsedMs: number;
  dropped: number;
  message: string | null;
}

export type PlaybackState =
  "idle" | "running" | "paused" | "stopping" | "finished" | "stopped" | "error";

export interface PlaybackProgress {
  index: number;
  eventCount: number;
  repeat: number;
  repeatCount: number;
}

export interface PlaybackStats {
  sent: number;
  failed: number;
}

export interface MacroPlaybackStatus {
  state: PlaybackState;
  progress: PlaybackProgress;
  stats: PlaybackStats;
  message: string | null;
}

export interface RepairOutcome {
  document: MacroDocument;
  removed: number;
  notes: string[];
}

// --------------------------------------------------------------- workflows

/// A typed workflow-local variable. Values are data and never executable.
export type WorkflowVariableType = "number" | "boolean" | "string";

export type WorkflowVariableValue =
  | { type: "number"; value: number }
  | { type: "boolean"; value: boolean }
  | { type: "string"; value: string };

export interface WorkflowVariable {
  name: string;
  kind: WorkflowVariableType;
  initial: WorkflowVariableValue;
}

/// Explicit graph ports. Simple nodes use `next`; a Condition uses `true`/`false`;
/// a Loop uses `body`/`exit`, and its body returns into the Loop's `body` input.
export type WorkflowPort = "next" | "true" | "false" | "body" | "exit";

export type WorkflowComparison =
  "eq" | "ne" | "lt" | "lte" | "gt" | "gte" | "isTrue" | "isFalse";

export type WorkflowOperand =
  | { source: "variable"; name: string }
  | { source: "literal"; value: WorkflowVariableValue };

export interface WorkflowCondition {
  left: WorkflowOperand;
  op: WorkflowComparison;
  right?: WorkflowOperand;
}

export type WorkflowLoopMode =
  | { type: "count"; count: number }
  | { type: "while"; condition: WorkflowCondition };

/// One node's executable configuration. Mirrors `workflows::model::NodeKind`.
export type WorkflowNodeKind =
  | { type: "start" }
  | {
      type: "mouseClick";
      button: MouseButton;
      /// Missing in documents written before window-relative workflows existed.
      coordinateMode?: CoordinateMode;
      x: number;
      y: number;
      count: number;
      intervalMs: number;
    }
  | {
      type: "keyPress";
      combo: string;
      holdMs: number;
      count: number;
      intervalMs: number;
    }
  | { type: "delay"; durationMs: number }
  | {
      type: "runMacro";
      macroId: string;
      repeatCount: number;
      speed: number;
    }
  | { type: "setVariable"; name: string; value: WorkflowVariableValue }
  | { type: "incrementVariable"; name: string; by: number }
  | { type: "condition"; condition: WorkflowCondition }
  | { type: "loop"; mode: WorkflowLoopMode }
  | { type: "end" };

export type WorkflowNodeType = WorkflowNodeKind["type"];

export interface WorkflowPosition {
  x: number;
  y: number;
}

/// A workflow node as stored: id, optional label and canvas position beside its kind.
export type WorkflowNode = {
  id: string;
  label?: string;
  position?: WorkflowPosition;
} & WorkflowNodeKind;

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  sourcePort?: WorkflowPort;
  targetPort?: WorkflowPort;
}

export interface WorkflowViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface WorkflowDocument {
  schemaVersion: number;
  id: string;
  name: string;
  createdAt: string;
  modifiedAt: string;
  variables?: WorkflowVariable[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  viewport?: WorkflowViewport;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  nodeCount: number;
  modifiedAt: string;
}

export type WorkflowRunState =
  "idle" | "running" | "stopping" | "completed" | "stopped" | "failed";

export interface WorkflowTraceEntry {
  step: number;
  /** Sanitized node name; never a configured key combination or coordinate. */
  title: string;
  nodeId: string;
  action: string;
  event: string;
  elapsedMs?: number;
  loopId?: string | null;
  loopIteration?: number | null;
  branch?: string | null;
}

export interface WorkflowProgress {
  index: number;
  total: number;
  completed: number;
  nodeId: string | null;
  lastNodeId?: string | null;
  step?: number;
  maxSteps?: number;
  elapsedMs?: number;
  loopId?: string | null;
  loopIteration?: number | null;
  branch?: string | null;
  branchSource?: string | null;
  variables?: Record<string, WorkflowVariableValue>;
  trace?: WorkflowTraceEntry[];
}

export interface WorkflowStatus {
  state: WorkflowRunState;
  workflowId: string | null;
  workflowName: string | null;
  progress: WorkflowProgress;
  paused: boolean;
  message: string | null;
  /** Absent in older mocks and status snapshots; the real backend always sends it. */
  mode?: "real" | "simulation";
}

/// A validation failure, with the node to highlight when it belongs to one.
export interface WorkflowProblem {
  message: string;
  nodeId?: string;
}

/// One authoritative reason the workflow cannot run, plus a plain-English next step.
export interface WorkflowIssue {
  severity: "error" | "warning";
  message: string;
  nodeId?: string;
  nodeTitle?: string;
  suggestion: string;
}
