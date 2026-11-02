// Supported cdp.mjs surface in Phase 4A.5.
//
// The transport is read-only diagnostics, bounded navigation, and a small set of
// named app operations. There is no generic JavaScript evaluation command. Unknown
// commands and unknown operations are refused before a devtools connection is made.
export const READ_ONLY_COMMANDS = Object.freeze([
  "ready",
  "state",
  "wf",
  "text",
  "getLabel",
  "wait",
  "shot",
  "nav",
  "op",
]);

export const MUTATING_COMMANDS = Object.freeze([
  "eval",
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

export const OPERATION_NAMES = Object.freeze([
  "app-state",
  "app-validate",
  "app-simulate",
  "app-stop",
  "app-unlock",
  "app-safety",
]);

const OPERATIONS_WITH_INPUT = Object.freeze(["app-validate", "app-simulate"]);

export const NAV_LABELS = Object.freeze([
  "Dashboard",
  "Auto Clicker",
  "Key Presser",
  "Macros",
  "Workflows",
  "Settings",
]);

export function assertCommandAllowed(command) {
  if (!READ_ONLY_COMMANDS.includes(command)) {
    throw new Error(
      `cdp command "${command}" is disabled: the Phase 4A.5 transport has no generic evaluation or input command`,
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

export function assertTestId(id) {
  if (
    typeof id !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)
  ) {
    throw new Error("data-testid is not a valid test identifier");
  }
}

export function assertOperationAllowed(name) {
  if (!OPERATION_NAMES.includes(name)) {
    throw new Error(
      `cdp operation "${name}" is not in the fixed app-operation allowlist`,
    );
  }
}

export function operationNeedsInput(name) {
  assertOperationAllowed(name);
  return OPERATIONS_WITH_INPUT.includes(name);
}
