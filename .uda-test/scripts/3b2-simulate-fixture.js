(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const text = (id) => ($(id)?.textContent || "").trim();
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const open = $("wf-open-3B2 simulation fixture");
  if (!open) throw new Error("fixture not in library");
  open.click();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(100);
    if (text("wf-notice").includes("Opened")) break;
  }
  await sleep(400);
  const doc = await invoke("workflow_load", { id: "w-3b2-simulation-fixture" });
  $("wf-simulate").click();
  let runningSeen = false;
  let samples = [];
  for (let i = 0; i < 200; i++) {
    await sleep(60);
    const state = $("wf-status")?.getAttribute("data-state");
    if (state === "running" || state === "stopping") {
      runningSeen = true;
      if (samples.length < 5)
        samples.push({
          active: text("wf-active-node"),
          loop: text("wf-loop-branch"),
          step: text("wf-step"),
          vars: text("wf-live-variables"),
        });
    }
    if (state === "completed" || state === "failed" || state === "stopped")
      break;
  }
  await sleep(200);
  const status = await invoke("workflow_status", {});
  const errors = [];
  if (status.progress.variables?.counter?.value !== 3)
    errors.push("counter != 3");
  if (status.progress.trace.filter((e) => e.action === "runMacro").length < 3)
    errors.push("macro trace < 3");
  if (status.mode !== "simulation") errors.push("mode not simulation");
  return JSON.stringify({
    nodes: doc.nodes.length,
    edges: doc.edges.length,
    runningSeen,
    samples,
    state: status.state,
    mode: status.mode,
    completed: status.progress.completed,
    step: status.progress.step,
    elapsedMs: status.progress.elapsedMs,
    variables: status.progress.variables,
    loop: {
      id: status.progress.loopId,
      iteration: status.progress.loopIteration,
      branch: status.progress.branch,
    },
    traceLen: status.progress.trace.length,
    macroEvents: status.progress.trace
      .filter((e) => e.action === "runMacro")
      .map((e) => e.event + ":it" + e.loopIteration),
    branchEvents: status.progress.trace
      .filter((e) => e.branch && e.action === "condition")
      .map((e) => e.event + ":" + e.branch + ":it" + e.loopIteration),
    ui: {
      status: text("wf-status"),
      progress: text("wf-progress"),
      vars: text("wf-live-variables"),
      traceCount: document.querySelectorAll("[data-testid=wf-trace-entry]")
        .length,
      banner: !!$("wf-simulation"),
    },
    errors,
  });
})();
