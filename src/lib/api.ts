import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  ClickerConfig,
  ClickerStatus,
  CoordinateMode,
  MacroDocument,
  MacroPlaybackStatus,
  MacroSummary,
  PressConfig,
  RecorderStatus,
  RepairOutcome,
  SafetyStatus,
  WindowTarget,
  WorkflowDocument,
  WorkflowIssue,
  WorkflowStatus,
  WorkflowSummary,
} from "./types";

/// True when running inside the Tauri shell (not a plain browser tab).
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const api = {
  clickerStart: (config: ClickerConfig) =>
    invoke<void>("clicker_start", { config }),
  clickerStop: () => invoke<void>("clicker_stop"),
  clickerStatus: () => invoke<ClickerStatus>("clicker_status"),
  keyPresserStart: (request: PressRequest) =>
    invoke<void>("key_presser_start", { request }),
  keyPresserStop: () => invoke<void>("key_presser_stop"),
  keyPresserStatus: () => invoke<ClickerStatus>("key_presser_status"),
  settingsGet: () => invoke<AppSettings>("settings_get"),
  settingsSave: (settings: AppSettings) =>
    invoke<void>("settings_save", { settings }),
  /// Why the last hotkey registration failed, if it did.
  hotkeyStatus: () => invoke<string | null>("hotkey_status"),

  /// Session-only target-window lock. The identity is never persisted.
  inputSafetyList: () => invoke<WindowTarget[]>("input_safety_list"),
  inputSafetyStatus: () => invoke<SafetyStatus>("input_safety_status"),
  inputSafetyLock: (hwnd: number) =>
    invoke<SafetyStatus>("input_safety_lock", { hwnd }),
  inputSafetyUnlock: () => invoke<SafetyStatus>("input_safety_unlock"),

  // Macro recording, editing and playback. Nothing here writes to disk except the
  // explicit save, import, rename and duplicate calls.
  recorderStart: (recordKeys: boolean, coordinateMode: CoordinateMode) =>
    invoke<void>("recorder_start", { recordKeys, coordinateMode }),
  recorderStop: () => invoke<void>("recorder_stop"),
  recorderStatus: () => invoke<RecorderStatus>("recorder_status"),
  /// Takes the finished recording out of the backend. It is then only in the editor.
  recorderTake: () => invoke<MacroDocument | null>("recorder_take"),
  recorderDiscard: () => invoke<void>("recorder_discard"),

  macroNew: (name: string) => invoke<MacroDocument>("macro_new", { name }),
  macroList: () => invoke<MacroSummary[]>("macro_list"),
  macroLoad: (id: string) => invoke<MacroDocument>("macro_load", { id }),
  macroSave: (document: MacroDocument) =>
    invoke<void>("macro_save", { document }),
  macroDelete: (id: string) => invoke<void>("macro_delete", { id }),
  macroDuplicate: (id: string, name: string) =>
    invoke<MacroDocument>("macro_duplicate", { id, name }),
  macroRename: (id: string, name: string) =>
    invoke<MacroDocument>("macro_rename", { id, name }),
  macroExport: (id: string) => invoke<string>("macro_export", { id }),
  macroImport: (json: string) =>
    invoke<MacroDocument>("macro_import", { json }),
  macroRepair: (document: MacroDocument) =>
    invoke<RepairOutcome>("macro_repair", { document }),
  macroPlay: (
    document: MacroDocument,
    repeatCount: number,
    speed: number,
    startDelayMs: number,
  ) =>
    invoke<void>("macro_play", {
      document,
      repeatCount,
      speed,
      startDelayMs,
    }),
  macroPause: () => invoke<boolean>("macro_pause"),
  macroResume: () => invoke<boolean>("macro_resume"),
  macroStopPlayback: () => invoke<void>("macro_stop_playback"),
  macroPlaybackStatus: () =>
    invoke<MacroPlaybackStatus>("macro_playback_status"),

  // Workflow library and runner. A run returns a validation problem (with the
  // offending node) instead of a bare string, so the editor can highlight it.
  workflowNew: (name: string) =>
    invoke<WorkflowDocument>("workflow_new", { name }),
  workflowList: () => invoke<WorkflowSummary[]>("workflow_list"),
  workflowLoad: (id: string) =>
    invoke<WorkflowDocument>("workflow_load", { id }),
  workflowSave: (document: WorkflowDocument) =>
    invoke<void>("workflow_save", { document }),
  workflowDelete: (id: string) => invoke<void>("workflow_delete", { id }),
  workflowDuplicate: (id: string, name: string) =>
    invoke<WorkflowDocument>("workflow_duplicate", { id, name }),
  workflowRename: (id: string, name: string) =>
    invoke<WorkflowDocument>("workflow_rename", { id, name }),
  workflowExport: (id: string) => invoke<string>("workflow_export", { id }),
  workflowImport: (json: string) =>
    invoke<WorkflowDocument>("workflow_import", { json }),
  workflowValidate: (document: WorkflowDocument) =>
    invoke<void>("workflow_validate", { document }),
  /// Authoritative first issue from the same planner Run uses. Null means runnable.
  workflowCheck: (document: WorkflowDocument) =>
    invoke<WorkflowIssue | null>("workflow_check", { document }),
  workflowRun: (document: WorkflowDocument) =>
    invoke<void>("workflow_run", { document }),
  workflowSimulate: (document: WorkflowDocument) =>
    invoke<void>("workflow_simulate", { document }),
  workflowStop: () => invoke<void>("workflow_stop"),
  workflowPause: () => invoke<boolean>("workflow_pause"),
  workflowResume: () => invoke<boolean>("workflow_resume"),
  workflowStatus: () => invoke<WorkflowStatus>("workflow_status"),
};

/// Request sent to the backend for a Key Presser run. Mirrors KeyPresserRequest in Rust.
export interface PressRequest {
  combo: string;
  holdMs: number;
  intervalMs: number;
  startDelayMs: number;
  continuous: boolean;
  repeatCount: number;
}

export function toPressRequest(c: PressConfig): PressRequest {
  return {
    combo: c.combo.trim(),
    holdMs: c.holdMs,
    intervalMs: c.intervalMs,
    startDelayMs: c.startDelayMs,
    continuous: c.continuous,
    repeatCount: c.repeatCount,
  };
}

/// Converts Tauri error values (strings or unknown objects) into a readable message.
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}
