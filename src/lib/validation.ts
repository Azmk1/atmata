import type { ClickerConfig, PressConfig } from "./types";

// Must match the limits in src-tauri/src/clicker/config.rs.
export const MIN_INTERVAL_MS = 10;
export const MAX_INTERVAL_MS = 3_600_000;
export const MAX_START_DELAY_MS = 60_000;
export const MAX_REPEAT_COUNT = 1_000_000;

// Must match the Key Presser limits in src-tauri/src/lib.rs (validate_press_plan).
export const MAX_HOLD_MS = 3_000;

/// Returns the first validation message for a Key Presser config, or null when valid.
/// The combination is checked for presence only; the backend parses it strictly.
export function validatePressConfig(c: PressConfig): string | null {
  if (c.combo.trim() === "") {
    return "Choose a key, such as E, F5, Space, or Ctrl+S.";
  }
  if (
    !Number.isInteger(c.intervalMs) ||
    c.intervalMs < MIN_INTERVAL_MS ||
    c.intervalMs > MAX_INTERVAL_MS
  ) {
    return `Key interval must be a whole number from ${MIN_INTERVAL_MS} to ${MAX_INTERVAL_MS} ms.`;
  }
  if (!Number.isInteger(c.holdMs) || c.holdMs < 0 || c.holdMs > MAX_HOLD_MS) {
    return `Hold must be a whole number from 0 to ${MAX_HOLD_MS} ms.`;
  }
  if (
    !Number.isInteger(c.startDelayMs) ||
    c.startDelayMs < 0 ||
    c.startDelayMs > MAX_START_DELAY_MS
  ) {
    return `Start delay must be from 0 to ${MAX_START_DELAY_MS} ms.`;
  }
  if (
    !c.continuous &&
    (!Number.isInteger(c.repeatCount) ||
      c.repeatCount < 1 ||
      c.repeatCount > MAX_REPEAT_COUNT)
  ) {
    return `Repeat count must be a whole number from 1 to ${MAX_REPEAT_COUNT.toLocaleString()}.`;
  }
  return null;
}

/// Returns the first validation message, or null when the config is valid.
export function validateClickerConfig(c: ClickerConfig): string | null {
  if (
    !Number.isInteger(c.intervalMs) ||
    c.intervalMs < MIN_INTERVAL_MS ||
    c.intervalMs > MAX_INTERVAL_MS
  ) {
    return `Click interval must be a whole number from ${MIN_INTERVAL_MS} to ${MAX_INTERVAL_MS} ms.`;
  }
  if (
    !Number.isInteger(c.startDelayMs) ||
    c.startDelayMs < 0 ||
    c.startDelayMs > MAX_START_DELAY_MS
  ) {
    return `Start delay must be from 0 to ${MAX_START_DELAY_MS} ms.`;
  }
  if (
    c.repeatMode === "count" &&
    (!Number.isInteger(c.repeatCount) ||
      c.repeatCount < 1 ||
      c.repeatCount > MAX_REPEAT_COUNT)
  ) {
    return `Repeat count must be a whole number from 1 to ${MAX_REPEAT_COUNT.toLocaleString()}.`;
  }
  if (
    c.positionMode === "fixed" &&
    (!Number.isInteger(c.x) || !Number.isInteger(c.y))
  ) {
    return "Fixed coordinates must be whole numbers.";
  }
  return null;
}
