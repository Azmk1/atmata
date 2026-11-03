// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const name = window.__WF_NAME;
  const list = await invoke("workflow_list", {});
  const summary = list.find((w) => w.name === name);
  if (!summary) throw new Error(`workflow not found: ${name}`);
  const doc = await invoke("workflow_load", { id: summary.id });
  await invoke("workflow_run", { document: doc });
  const started = Date.now();
  let status = await invoke("workflow_status", {});
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() - started < 15000
  ) {
    await new Promise((r) => setTimeout(r, 20));
    status = await invoke("workflow_status", {});
  }
  return JSON.stringify({
    workflow: doc.name,
    state: status.state,
    message: status.message,
    elapsedMs: Date.now() - started,
    progress: status.progress,
  });
})();
