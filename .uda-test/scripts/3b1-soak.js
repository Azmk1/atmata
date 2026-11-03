// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const at = (x, y) => ({ x, y });
  const edge = (
    id,
    source,
    target,
    sourcePort = "next",
    targetPort = "next",
  ) => ({
    id,
    source,
    target,
    sourcePort,
    targetPort,
  });
  const document = {
    schemaVersion: 2,
    id: "w-3b1-soak",
    name: "3B1 soak fixture",
    createdAt: "2026-10-30T03:40:00Z",
    modifiedAt: "2026-10-30T03:40:00Z",
    variables: [
      {
        name: "counter",
        kind: "number",
        initial: { type: "number", value: 0 },
      },
    ],
    nodes: [
      { id: "start-1", type: "start", position: at(80, 160) },
      { id: "end-1", type: "end", position: at(760, 160) },
      {
        id: "loop",
        type: "loop",
        mode: { type: "count", count: 10 },
        position: at(280, 200),
      },
      {
        id: "inc",
        type: "incrementVariable",
        name: "counter",
        by: 1,
        position: at(480, 200),
      },
      {
        id: "delay",
        type: "delay",
        durationMs: 0,
        position: at(600, 200),
      },
    ],
    edges: [
      edge("e1", "start-1", "loop"),
      edge("e2", "loop", "inc", "body"),
      edge("e3", "inc", "delay"),
      edge("e4", "delay", "loop", "next", "body"),
      edge("e5", "loop", "end-1", "exit"),
    ],
  };
  await invoke("workflow_save", { document });

  const runOnce = async () => {
    await invoke("workflow_run", { document });
    let status = await invoke("workflow_status", {});
    const deadline = Date.now() + 3000;
    while (
      ["running", "stopping"].includes(status.state) &&
      Date.now() < deadline
    ) {
      await sleep(10);
      status = await invoke("workflow_status", {});
    }
    return status;
  };

  for (let i = 0; i < 3; i++) await runOnce();
  const started = performance.now();
  const states = [];
  let last = null;
  for (let i = 0; i < 50; i++) {
    last = await runOnce();
    states.push(last.state);
  }
  const elapsed = performance.now() - started;
  return JSON.stringify({
    runs: states.length,
    states: [...new Set(states)],
    elapsedMs: Math.round(elapsed),
    finalStep: last.progress.step,
    finalVariables: last.progress.variables,
    traceLength: last.progress.trace.length,
    statusJsonBytes: JSON.stringify(last).length,
  });
})();
