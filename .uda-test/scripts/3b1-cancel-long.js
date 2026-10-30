(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = await invoke("workflow_load", { id: "w-3b1-cancel-long" });
  const before = await invoke("workflow_status", {});
  await invoke("workflow_run", { document: doc });
  await sleep(450);
  const stopRequested = Date.now();
  await invoke("workflow_stop", {});
  let status = await invoke("workflow_status", {});
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() - stopRequested < 3000
  ) {
    await sleep(10);
    status = await invoke("workflow_status", {});
  }
  const stopLatencyMs = Date.now() - stopRequested;
  const stoppedStep = status.progress.step;
  const stoppedAt = status.progress.elapsedMs;
  await sleep(600);
  const later = await invoke("workflow_status", {});
  return JSON.stringify({
    before: before.state,
    state: status.state,
    stopLatencyMs,
    stoppedStep,
    stoppedAt,
    laterState: later.state,
    laterStep: later.progress.step,
    laterElapsedMs: later.progress.elapsedMs,
    traceLength: status.progress.trace.length,
    message: status.message,
  });
})();
