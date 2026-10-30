(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const name = window.__WF_NAME;
  const list = await invoke("workflow_list", {});
  const summary = list.find((w) => w.name === name);
  if (!summary) throw new Error(`workflow not found: ${name}`);
  const doc = await invoke("workflow_load", { id: summary.id });
  await invoke("workflow_run", { document: doc });
  const started = Date.now();
  const samples = [];
  let status = await invoke("workflow_status", {});
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() - started < 15000
  ) {
    samples.push({
      t: Date.now() - started,
      node: status.progress.nodeId,
      loop: status.progress.loopIteration,
      branch: status.progress.branch,
      vars: status.progress.variables,
    });
    await new Promise((r) => setTimeout(r, 25));
    status = await invoke("workflow_status", {});
  }
  return JSON.stringify({
    workflow: doc.name,
    state: status.state,
    message: status.message,
    elapsedMs: Date.now() - started,
    iterations: [
      ...new Set(samples.map((s) => s.loop).filter((value) => value !== null)),
    ],
    branches: [...new Set(samples.map((s) => s.branch).filter(Boolean))],
    variables: status.progress.variables,
    traceLength: status.progress.trace.length,
    samples: samples.length,
  });
})();
