// Supported cdp.mjs commands in Phase 4A.4. The devtools transport is intentionally
// read-only: it can inspect the app and navigate pages, but cannot activate
// input-producing controls or use arbitrary script files. `eval` remains available for
// fixed read-only app queries used by the development MCP, with explicit token guards.
// This is a supported-interface restriction, not a claim that a developer with file or
// shell access cannot call Windows input APIs.
export const READ_ONLY_COMMANDS = Object.freeze([
  "ready",
  "state",
  "wf",
  "text",
  "getLabel",
  "wait",
  "shot",
  "nav",
  "eval",
]);

export const MUTATING_COMMANDS = Object.freeze([
  "evalfile",
  "click",
  "clickText",
  "set",
  "setLabel",
  "mouse",
  "drag",
  "wheel",
  "connect",
  "selectNode",
  "soak",
  "dialog",
  "scrollTo",
]);

export const NAV_LABELS = Object.freeze([
  "Dashboard",
  "Auto Clicker",
  "Key Presser",
  "Macros",
  "Workflows",
  "Settings",
]);

const INPUT_EXPRESSION_TOKENS = [
  /\bworkflow_run\b/i,
  /\bclicker_start\b/i,
  /\bkey_presser_start\b/i,
  /\bkeypresser_start\b/i,
  /\brecorder_start\b/i,
  /\bmacro_playback_start\b/i,
  /\bplayback_start\b/i,
  /\binput_send\b/i,
  /\bmouse_event\b/i,
  /\bkeybd_event\b/i,
  /\bSendInput\b/i,
  /\.click\s*\(/,
  /\bdispatchEvent\s*\(/,
  /Input\.dispatch(?:Mouse|Key)Event/,
];

export function assertCommandAllowed(command) {
  if (!READ_ONLY_COMMANDS.includes(command)) {
    throw new Error(
      `cdp command "${command}" is disabled: the Phase 4A.4 transport is read-only`,
    );
  }
}

export function assertNavLabel(label) {
  if (!NAV_LABELS.includes(label)) {
    throw new Error(
      `navigation label "${label}" is not in the read-only allowlist`,
    );
  }
}

export function assertReadOnlyExpression(expression) {
  if (typeof expression !== "string" || expression.length === 0) {
    throw new Error("cdp eval requires a non-empty read-only expression");
  }
  for (const token of INPUT_EXPRESSION_TOKENS) {
    if (token.test(expression)) {
      throw new Error(
        "cdp eval refused an expression containing a real-input or UI-interaction operation",
      );
    }
  }
}
