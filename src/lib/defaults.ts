import type { AppSettings, ClickerConfig, PressConfig } from "./types";

export const DEFAULT_CLICKER: ClickerConfig = {
  button: "left",
  intervalMs: 100,
  repeatMode: "count",
  repeatCount: 10,
  startDelayMs: 0,
  positionMode: "current",
  x: 0,
  y: 0,
};

export const DEFAULT_PRESS: PressConfig = {
  combo: "E",
  holdMs: 50,
  intervalMs: 500,
  startDelayMs: 0,
  continuous: false,
  repeatCount: 10,
};

// Must match SCHEMA_VERSION in src-tauri/src/settings.rs.
export const SCHEMA_VERSION = 3;

export const DEFAULT_SETTINGS: AppSettings = {
  schemaVersion: SCHEMA_VERSION,
  clicker: DEFAULT_CLICKER,
  keyPresser: DEFAULT_PRESS,
  emergencyStopShortcut: "Ctrl+Alt+Shift+Pause",
  toggleAutoClickerShortcut: "Ctrl+Alt+F1",
  toggleKeyPresserShortcut: "Ctrl+Alt+F2",
  toggleRecordingShortcut: "Ctrl+Alt+F3",
  togglePlaybackShortcut: "Ctrl+Alt+F4",
  reducedMotion: false,
};
