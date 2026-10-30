(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (id) => ($(id)?.textContent || "").trim();
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const state = () => $("wf-status")?.getAttribute("data-state");
  const open = async (name) => {
    const button = $("wf-open-" + name);
    if (!button) throw new Error("no " + name);
    button.click();
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await sleep(100);
      if (text("wf-notice").includes('Opened "' + name)) break;
    }
    await sleep(300);
  };
  const simulate = async (name) => {
    await open(name);
    const before = {
      elapsed: text("wf-elapsed"),
      trace: document.querySelectorAll("[data-testid=wf-trace-entry]").length,
    };
    $("wf-simulate").click();
    const deadline = Date.now() + 12000;
    let sawRunning = false;
    let samples = [];
    while (Date.now() < deadline) {
      await sleep(80);
      const s = state();
      if (s === "running" || s === "stopping") {
        sawRunning = true;
        if (samples.length < 8) {
          samples.push({
            active: text("wf-active-node"),
            loop: text("wf-loop-branch"),
            elapsed: text("wf-elapsed"),
            step: text("wf-step"),
            vars: text("wf-live-variables"),
          });
        }
      }
      if (s === "completed" || s === "failed" || s === "stopped") break;
    }
    await sleep(200);
    const status = await invoke("workflow_status", {});
    return {
      name,
      sawRunning,
      samples,
      state: state(),
      mode: $("wf-status")?.getAttribute("data-mode"),
      banner: !!$("wf-simulation"),
      status: text("wf-status"),
      progress: text("wf-progress"),
      step: text("wf-step"),
      active: text("wf-active-node"),
      last: text("wf-last-node"),
      loop: text("wf-loop-branch"),
      elapsed: text("wf-elapsed"),
      vars: text("wf-live-variables"),
      traceCount: document.querySelectorAll("[data-testid=wf-trace-entry]")
        .length,
      trace: text("wf-trace").slice(0, 900),
      error: text("wf-error"),
      backend: {
        state: status.state,
        mode: status.mode,
        completed: status.progress.completed,
        step: status.progress.step,
        elapsedMs: status.progress.elapsedMs,
        variables: status.progress.variables,
        loopId: status.progress.loopId,
        loopIteration: status.progress.loopIteration,
        branch: status.progress.branch,
        traceLen: status.progress.trace.length,
      },
      before,
    };
  };
  const results = [];
  results.push(await simulate("Simple click loop"));
  results.push(await simulate("Conditional action"));
  results.push(await simulate("Counter-based repetition"));
  results.push(await simulate("Keyboard sequence"));
  return JSON.stringify(results);
})();
