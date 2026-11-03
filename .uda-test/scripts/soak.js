// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = {
    schemaVersion: 1,
    id: "w-accept-soak",
    name: "Accept soak",
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "d-1",
        type: "delay",
        durationMs: 150,
        position: { x: 280, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 480, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start-1", target: "d-1" },
      { id: "e2", source: "d-1", target: "end-1" },
    ],
  };
  await invoke("workflow_save", { document: doc });

  const runOnce = async () => {
    await invoke("workflow_run", { document: doc });
    const deadline = Date.now() + 3000;
    let s = await invoke("workflow_status", {});
    while (["running", "stopping"].includes(s.state) && Date.now() < deadline) {
      await sleep(10);
      s = await invoke("workflow_status", {});
    }
    return s.state;
  };

  // Warm up so the first-run allocations do not look like growth.
  for (let i = 0; i < 3; i++) await runOnce();

  const started = performance.now();
  const states = [];
  for (let i = 0; i < 20; i++) states.push(await runOnce());
  const elapsed = performance.now() - started;

  const status = await invoke("workflow_status", {});
  return JSON.stringify({
    runs: states.length,
    states: [...new Set(states)],
    elapsedMs: Math.round(elapsed),
    statusJsonBytes: JSON.stringify(status).length,
    state: status.state,
    progress: status.progress,
  });
})();
