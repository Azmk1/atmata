// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  $("wf-run").click();
  const deadline = Date.now() + 10000;
  let s = null;
  let runningSeen = false;
  while (Date.now() < deadline) {
    await sleep(20);
    s = await invoke("workflow_status", {});
    if (s.state === "running") runningSeen = true;
    if (!["running", "stopping"].includes(s.state)) break;
  }
  await sleep(300);
  s = await invoke("workflow_status", {});
  return JSON.stringify({
    runningSeen,
    state: s.state,
    mode: s.mode,
    message: s.message,
    completed: s.progress.completed,
    step: s.progress.step,
    node: s.progress.nodeId,
    last: s.progress.lastNodeId,
    traceLen: s.progress.trace.length,
    ui: {
      status: document
        .querySelector("[data-testid=wf-status]")
        ?.textContent.trim(),
      error: document
        .querySelector("[data-testid=wf-error]")
        ?.textContent.trim(),
    },
  });
})();
