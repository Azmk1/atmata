// Fixed page operations used by cdp.mjs and the development MCP.
//
// These are not a JavaScript expression interface. Every operation has one fixed
// script shape, and the only caller data is a bounded workflow document that is
// JSON-encoded into the fixed script. No operation can start an input engine:
// simulation is `workflow_simulate`, which creates no device and sends no input.

import { assertOperationAllowed, operationNeedsInput } from "./cdp-policy.mjs";

const MAX_DOCUMENT_BYTES = 512 * 1024;

const STATE_SCRIPT = `(async () => {
  const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const safe = async (cmd, args = {}) => {
    try { return { value: await invoke(cmd, args) }; }
    catch (error) { return { error: String(error) }; }
  };
  const info = await safe("app_info");
  if (info.error) {
    return JSON.stringify({
      available: true,
      info: null,
      warning: "the running build does not expose app_info"
    });
  }
  const [workflow, clicker, keyPresser, recorder, playback, safety, lease, settings, hotkeyError] =
    await Promise.all([
      safe("workflow_status"), safe("clicker_status"), safe("key_presser_status"),
      safe("recorder_status"), safe("macro_playback_status"), safe("input_safety_status"),
      safe("input_lease_status"), safe("settings_get"), safe("hotkey_status")
    ]);
  return JSON.stringify({
    available: true,
    at: new Date().toISOString(),
    info: info.value,
    workflow: workflow.value ?? { error: workflow.error },
    clicker: clicker.value ?? { error: clicker.error },
    keyPresser: keyPresser.value ?? { error: keyPresser.error },
    recorder: recorder.value ?? { error: recorder.error },
    playback: playback.value ?? { error: playback.error },
    safety: safety.value ?? { error: safety.error },
    lease: lease.value ?? { error: lease.error },
    settings: settings.value
      ? {
          hotkeyWorkflowId: settings.value.hotkeyWorkflowId,
          hotkeyMacroId: settings.value.hotkeyMacroId,
          startWorkflowShortcut: settings.value.startWorkflowShortcut,
          stopWorkflowShortcut: settings.value.stopWorkflowShortcut,
          toggleWorkflowShortcut: settings.value.toggleWorkflowShortcut,
          emergencyStopShortcut: settings.value.emergencyStopShortcut
        }
      : { error: settings.error },
    hotkeyError: hotkeyError.value ?? null
  });
})()`;

const STOP_SCRIPT = `(async () => {
  await window.__TAURI_INTERNALS__.invoke("workflow_stop");
  return JSON.stringify({ ok: true });
})()`;

const UNLOCK_SCRIPT = `(async () =>
  JSON.stringify(await window.__TAURI_INTERNALS__.invoke("input_safety_unlock"))
)()`;

const SAFETY_SCRIPT = `(async () =>
  JSON.stringify(await window.__TAURI_INTERNALS__.invoke("input_safety_status"))
)()`;

function documentFrom(payload) {
  const document = payload?.document;
  if (!document || typeof document !== "object" || Array.isArray(document)) {
    throw new Error("this operation requires a workflow document object");
  }
  let encoded;
  try {
    encoded = JSON.stringify(document);
  } catch {
    throw new Error("workflow document is not JSON data");
  }
  if (Buffer.byteLength(encoded, "utf8") > MAX_DOCUMENT_BYTES) {
    throw new Error("workflow document exceeds the operation size limit");
  }
  return encoded;
}

function validateScript(document) {
  return `(async () => {
    const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const doc = ${document};
    const started = performance.now();
    let error = null;
    let issue = null;
    try { await invoke("workflow_validate", { document: doc }); }
    catch (e) { error = e && typeof e === "object" ? e : { message: String(e) }; }
    try { issue = await invoke("workflow_check", { document: doc }); }
    catch (e) { if (!error) error = e && typeof e === "object" ? e : { message: String(e) }; }
    return JSON.stringify({
      valid: error === null,
      error,
      issue,
      durationMs: Math.round((performance.now() - started) * 10) / 10
    });
  })()`;
}

function simulateScript(document) {
  return `(async () => {
    const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const doc = ${document};
    try {
      await invoke("workflow_simulate", { document: doc });
    } catch (error) {
      return JSON.stringify({
        startError: (error && (error.message || error.toString())) || "simulation refused"
      });
    }
    let status = null;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      status = await invoke("workflow_status", {});
      if (!["running", "stopping"].includes(status.state)) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    return JSON.stringify({ status, timedOut: Date.now() >= deadline });
  })()`;
}

export function buildCdpOperation(name, payload = undefined) {
  assertOperationAllowed(name);
  const needsInput = operationNeedsInput(name);
  if (!needsInput && payload !== undefined) {
    throw new Error(`operation "${name}" does not accept input`);
  }
  switch (name) {
    case "app-state":
      return STATE_SCRIPT;
    case "app-validate":
      return validateScript(documentFrom(payload));
    case "app-simulate":
      return simulateScript(documentFrom(payload));
    case "app-stop":
      return STOP_SCRIPT;
    case "app-unlock":
      return UNLOCK_SCRIPT;
    case "app-safety":
      return SAFETY_SCRIPT;
    default:
      throw new Error(`operation "${name}" has no fixed implementation`);
  }
}

export { MAX_DOCUMENT_BYTES };
