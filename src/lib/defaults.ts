import type { AppSettings, ClickerConfig } from "./types";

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

export const DEFAULT_SETTINGS: AppSettings = {
  clicker: DEFAULT_CLICKER,
  emergencyStopShortcut: "Ctrl+Alt+Shift+Pause",
  reducedMotion: false,
};
