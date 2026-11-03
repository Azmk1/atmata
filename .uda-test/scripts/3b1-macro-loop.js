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
  const document = {
    schemaVersion: 2,
    id: "w-3b1-macro-loop",
    name: "3B1 macro loop fixture",
    createdAt: "2026-10-30T03:20:00Z",
    modifiedAt: "2026-10-30T03:20:00Z",
    variables: [],
    nodes: [
      { id: "start-1", type: "start", position: at(80, 160) },
      {
        id: "loop",
        type: "loop",
        mode: { type: "count", count: 3 },
        position: at(280, 200),
      },
      {
        id: "macro",
        type: "runMacro",
        macroId: "m-1793162000000-0",
        repeatCount: 1,
        speed: 1,
        position: at(480, 200),
      },
      { id: "end-1", type: "end", position: at(680, 160) },
    ],
    edges: [
      {
        id: "e1",
        source: "start-1",
        target: "loop",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e2",
        source: "loop",
        target: "macro",
        sourcePort: "body",
        targetPort: "next",
      },
      {
        id: "e3",
        source: "macro",
        target: "loop",
        sourcePort: "next",
        targetPort: "body",
      },
      {
        id: "e4",
        source: "loop",
        target: "end-1",
        sourcePort: "exit",
        targetPort: "next",
      },
    ],
  };
  await invoke("workflow_save", { document });
  await invoke("workflow_run", { document });
  let status = await invoke("workflow_status", {});
  const started = Date.now();
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() - started < 15000
  ) {
    await sleep(20);
    status = await invoke("workflow_status", {});
  }
  return JSON.stringify({
    state: status.state,
    message: status.message,
    elapsedMs: Date.now() - started,
    step: status.progress.step,
    branch: status.progress.branch,
    iterations: [
      ...new Set(
        status.progress.trace
          .filter((t) => t.nodeId === "loop")
          .map((t) => t.step),
      ),
    ],
    macroStarts: status.progress.trace.filter(
      (t) => t.nodeId === "macro" && t.event === "started",
    ).length,
    macroCompletes: status.progress.trace.filter(
      (t) => t.nodeId === "macro" && t.event === "completed",
    ).length,
    traceLength: status.progress.trace.length,
  });
})();
