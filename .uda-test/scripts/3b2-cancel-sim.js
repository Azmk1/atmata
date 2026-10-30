(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (id) => ($(id)?.textContent || "").trim();
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const t0 = performance.now();
  $("wf-simulate").click();
  // Wait for the runner to accept the start, then press Stop as a user would.
  let stopEnabledAt = null;
  for (let i = 0; i < 400; i++) {
    if (!$("wf-stop").disabled) {
      stopEnabledAt = performance.now();
      break;
    }
    await sleep(2);
  }
  if (stopEnabledAt === null) throw new Error("Stop never became enabled");
  $("wf-stop").click();
  const clickedAt = performance.now();
  let stoppedAt = null;
  let lastStep = 0;
  for (let i = 0; i < 600; i++) {
    await sleep(5);
    const s = await invoke("workflow_status", {});
    lastStep = s.progress.step;
    if (
      s.state === "stopped" ||
      s.state === "completed" ||
      s.state === "failed"
    ) {
      stoppedAt = performance.now();
      break;
    }
  }
  await sleep(400);
  const after = await invoke("workflow_status", {});
  return JSON.stringify({
    stopEnabledMs:
      stopEnabledAt === null ? null : Math.round(stopEnabledAt - t0),
    cancelRequestedMs: Math.round(clickedAt - t0),
    stoppedMs: stoppedAt === null ? null : Math.round(stoppedAt - t0),
    cancelLatencyMs:
      stoppedAt === null ? null : Math.round(stoppedAt - clickedAt),
    state: after.state,
    mode: after.mode,
    completed: after.progress.completed,
    step: after.progress.step,
    stepAtStop: lastStep,
    stepAfter: after.progress.step,
    traceLen: after.progress.trace.length,
    message: after.message,
    uiStatus: text("wf-status"),
    uiStep: text("wf-step"),
    uiProgress: text("wf-progress"),
    uiTrace: document.querySelectorAll("[data-testid=wf-trace-entry]").length,
  });
})();
