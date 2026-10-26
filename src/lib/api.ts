import { invoke } from "@tauri-apps/api/core";
import type { AppSettings, ClickerConfig, ClickerStatus } from "./types";

/// True when running inside the Tauri shell (not a plain browser tab).
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export const api = {
  clickerStart: (config: ClickerConfig) =>
    invoke<void>("clicker_start", { config }),
  clickerStop: () => invoke<void>("clicker_stop"),
  clickerStatus: () => invoke<ClickerStatus>("clicker_status"),
  settingsGet: () => invoke<AppSettings>("settings_get"),
  settingsSave: (settings: AppSettings) =>
    invoke<void>("settings_save", { settings }),
};

/// Converts Tauri error values (strings or unknown objects) into a readable message.
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}
