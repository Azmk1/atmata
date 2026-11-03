// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const snapshot = () => ({
    state: $("wf-status") ? $("wf-status").getAttribute("data-state") : null,
    error: $("wf-error") ? $("wf-error").textContent.trim() : null,
    notice: $("wf-notice") ? $("wf-notice").textContent.trim() : null,
  });
  // 1. The editor's own pre-check.
  const before = snapshot();
  $("wf-run").click();
  await sleep(600);
  const afterUi = snapshot();
  // 2. The authoritative backend path, bypassing the editor's pre-check.
  const doc = {
    schemaVersion: 1,
    id: "w-accept-missing",
    name: "Accept missing macro",
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "rm-1",
        type: "runMacro",
        macroId: "m-9999999999999-9",
        repeatCount: 1,
        speed: 1,
        position: { x: 280, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 480, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start-1", target: "rm-1" },
      { id: "e2", source: "rm-1", target: "end-1" },
    ],
  };
  let backend;
  try {
    await window.__TAURI_INTERNALS__.invoke("workflow_run", { document: doc });
    backend = { accepted: true };
  } catch (e) {
    backend = { accepted: false, error: e && (e.message || String(e)) };
  }
  await sleep(400);
  const status = await window.__TAURI_INTERNALS__.invoke("workflow_status", {});
  return JSON.stringify({
    before,
    afterUi,
    backend,
    statusAfter: { state: status.state, message: status.message },
  });
})();
