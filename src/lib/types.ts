export type MouseButton = "left" | "right" | "middle";
export type RepeatMode = "count" | "continuous";
export type PositionMode = "current" | "fixed";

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

export interface AppSettings {
  schemaVersion: number;
  clicker: ClickerConfig;
  keyPresser: PressConfig;
  emergencyStopShortcut: string;
  toggleAutoClickerShortcut: string;
  toggleKeyPresserShortcut: string;
  reducedMotion: boolean;
}

export type HotkeyAction =
  "emergencyStop" | "toggleAutoClicker" | "toggleKeyPresser";
