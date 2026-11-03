// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args = {}) =>
    window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const windows = await invoke("input_safety_list");
  const target = windows.find(
    (item) => item.title === "UDA Key Target (test)" && item.available,
  );
  if (!target) throw new Error("approved target is not available");
  await invoke("input_safety_lock", { hwnd: target.hwnd });
  const macro = {
    schemaVersion: 1,
    id: "m-phase4a1-precision",
    name: "Phase 4A.1 precision",
    createdAt: "2026-10-31T00:00:00Z",
    modifiedAt: "2026-10-31T00:00:00Z",
    events: [
      { delayMs: 0, type: "mouseMove", mode: "window", x: 100, y: 100 },
      { delayMs: 0, type: "mouseDown", button: "left" },
      { delayMs: 0, type: "mouseUp", button: "left" },
      { delayMs: 0, type: "keyDown", key: "E" },
      { delayMs: 40, type: "keyUp", key: "E" },
    ],
  };
  await invoke("macro_save", { document: macro });
  const document = {
    schemaVersion: 2,
    id: "w-phase4a1-nested",
    name: "Phase 4A.1 nested macro",
    createdAt: "2026-10-31T00:00:00Z",
    modifiedAt: "2026-10-31T00:00:00Z",
    variables: [],
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "run-1",
        type: "runMacro",
        macroId: macro.id,
        repeatCount: 1,
        speed: 1,
        position: { x: 280, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 480, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start-1", target: "run-1" },
      { id: "e2", source: "run-1", target: "end-1" },
    ],
  };
  await invoke("workflow_save", { document });
  await invoke("workflow_run", { document });
  let status;
  const deadline = Date.now() + 8000;
  do {
    await sleep(25);
    status = await invoke("workflow_status");
  } while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() < deadline
  );
  return JSON.stringify({
    state: status.state,
    message: status.message,
    completed: status.progress.completed,
    trace: status.progress.trace.map((row) => ({
      action: row.action,
      event: row.event,
      node: row.nodeId,
    })),
  });
})();
