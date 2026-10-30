(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (id) => ($(id)?.textContent || "").trim();
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const t0 = performance.now();
  $("wf-run").click();
  const deadline = Date.now() + 15000;
  let samples = [];
  let state = null;
  while (Date.now() < deadline) {
    await sleep(30);
    state = await invoke("workflow_status", {});
    if (samples.length < 10 && state.state === "running") {
      samples.push({
        active: state.progress.nodeId,
        loop: state.progress.loopId + "#" + state.progress.loopIteration,
        branch: state.progress.branch,
        step: state.progress.step,
        vars: JSON.stringify(state.progress.variables),
      });
    }
    if (!["running", "stopping"].includes(state.state)) break;
  }
  const elapsed = Math.round(performance.now() - t0);
  return JSON.stringify({
    elapsedMs: elapsed,
    state: state.state,
    mode: state.mode,
    message: state.message,
    completed: state.progress.completed,
    step: state.progress.step,
    variables: state.progress.variables,
    traceLen: state.progress.trace.length,
    macroEvents: state.progress.trace.filter((e) => e.action === "runMacro"),
    samples,
    ui: {
      status: text("wf-status"),
      banner: !!$("wf-simulation"),
      progress: text("wf-progress"),
      vars: text("wf-live-variables"),
      last: text("wf-last-node"),
      traceCount: document.querySelectorAll("[data-testid=wf-trace-entry]")
        .length,
      error: text("wf-error"),
    },
  });
})();
