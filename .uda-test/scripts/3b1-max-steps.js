// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = await invoke("workflow_load", { id: "w-3b1-max-steps" });
  const started = Date.now();
  await invoke("workflow_run", { document: doc });
  let status = await invoke("workflow_status", {});
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() - started < 120000
  ) {
    await sleep(50);
    status = await invoke("workflow_status", {});
  }
  return JSON.stringify({
    state: status.state,
    message: status.message,
    elapsedMs: Date.now() - started,
    step: status.progress.step,
    maxSteps: status.progress.maxSteps,
    traceLength: status.progress.trace.length,
    iterations: status.progress.loopIteration,
  });
})();
