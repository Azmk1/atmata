import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  ClickerConfig,
  ClickerStatus,
  PressConfig,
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
