import test from "node:test";
import assert from "node:assert/strict";
import {
  MUTATING_COMMANDS,
  NAV_LABELS,
  READ_ONLY_COMMANDS,
  assertCommandAllowed,
  assertNavLabel,
  assertReadOnlyExpression,
} from "./lib/cdp-policy.mjs";

test("cdp exposes only read-only diagnostics and bounded navigation", () => {
  for (const command of READ_ONLY_COMMANDS) {
    assert.doesNotThrow(() => assertCommandAllowed(command), command);
  }
  for (const command of ["evalfile", "click", "set", "soak", "mouse"]) {
    assert.throws(() => assertCommandAllowed(command), /disabled/, command);
  }
});

test("every known mutation command is denied and no read-only command is listed twice", () => {
  assert.equal(new Set(READ_ONLY_COMMANDS).size, READ_ONLY_COMMANDS.length);
  for (const command of MUTATING_COMMANDS) {
    assert.throws(() => assertCommandAllowed(command), /disabled/, command);
  }
});

test("navigation is limited to application pages", () => {
  for (const label of NAV_LABELS)
    assert.doesNotThrow(() => assertNavLabel(label));
  for (const label of [
    "Start",
    "Emergency Stop",
    "Record",
    "Run workflow",
    "",
  ]) {
    assert.throws(() => assertNavLabel(label), /allowlist/, label);
  }
});

test("eval permits read-only queries but refuses known input and interaction paths", () => {
  assert.doesNotThrow(() =>
    assertReadOnlyExpression(
      `(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke("workflow_status")))()`,
    ),
  );
  assert.doesNotThrow(() =>
    assertReadOnlyExpression(
      `document.querySelector('[data-testid="wf-status"]').textContent`,
    ),
  );
  for (const expression of [
    `window.__TAURI_INTERNALS__.invoke("workflow_run")`,
    `window.__TAURI_INTERNALS__.invoke("clicker_start")`,
    `document.querySelector('[data-testid="clicker-start"]').click()`,
    `window.__TAURI_INTERNALS__.invoke("recorder_start")`,
    `element.dispatchEvent(new MouseEvent("click"))`,
  ]) {
    assert.throws(
      () => assertReadOnlyExpression(expression),
      /real-input|interaction/,
      expression,
    );
  }
});
