// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};
  const leaseDoc = {
    schemaVersion: 1,
    id: "w-accept-lease",
    name: "Accept lease hold",
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "d-1",
        type: "delay",
        durationMs: 15000,
        position: { x: 280, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 480, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start-1", target: "d-1" },
      { id: "e2", source: "d-1", target: "end-1" },
    ],
  };
  const attempt = async (label, fn) => {
    try {
      await fn();
      return { label, accepted: true };
    } catch (e) {
      return { label, accepted: false, error: e && (e.message || String(e)) };
    }
  };
  const wf = () => invoke("workflow_status", {});
  const waitIdle = async (ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const s = await wf();
      if (!["running", "stopping"].includes(s.state)) return s.state;
      if (Date.now() > deadline) return "timeout:" + s.state;
      await sleep(200);
    }
  };

  // --- Recorder holds the lease (records nothing, injects nothing).
  const recorder = await attempt("recorder_start", () =>
    invoke("recorder_start", { recordKeys: false }),
  );
  await sleep(300);
  const recorderState = (await invoke("recorder_status", {})).state;
  const recorderVsWorkflow = await attempt("workflow_run", () =>
    invoke("workflow_run", { document: leaseDoc }),
  );
  out.recorderHolding = {
    recorder,
    recorderState,
    workflowStart: recorderVsWorkflow,
  };
  await invoke("recorder_stop", {});
  await sleep(400);

  // Immediate reuse: workflow starts right after the recorder released.
  const workflowAfterRecorder = await attempt("workflow_run", () =>
    invoke("workflow_run", { document: leaseDoc }),
  );
  out.workflowAfterRecorderRelease = workflowAfterRecorder;
  await sleep(400);
  out.workflowRunning = (await wf()).state;

  // --- Workflow holds the lease. Every other automation must be rejected
  // before it sends any input.
  const keyRequest = {
    combo: "E",
    holdMs: 50,
    intervalMs: 300,
    startDelayMs: 0,
    continuous: false,
    repeatCount: 3,
  };
  const clickerConfig = {
    button: "left",
    intervalMs: 5000,
    repeatMode: "continuous",
    repeatCount: 10,
    startDelayMs: 0,
    positionMode: "fixed",
    x: 400,
    y: 400,
  };
  const macro = await invoke("macro_load", { id: "m-1793162000000-0" });

  out.workflowVsOthers = [];
  out.workflowVsOthers.push(
    await attempt("key_presser_start", () =>
      invoke("key_presser_start", { request: keyRequest }),
    ),
  );
  out.workflowVsOthers.push(
    await attempt("clicker_start", () =>
      invoke("clicker_start", { config: clickerConfig }),
    ),
  );
  out.workflowVsOthers.push(
    await attempt("recorder_start", () =>
      invoke("recorder_start", { recordKeys: false }),
    ),
  );
  out.workflowVsOthers.push(
    await attempt("macro_play", () =>
      invoke("macro_play", {
        document: macro,
        repeatCount: 1,
        speed: 1,
        startDelayMs: 0,
      }),
    ),
  );

  out.workflowStillRunning = (await wf()).state;

  // --- Stop it, then a new automation must start immediately.
  await invoke("workflow_stop", {});
  out.workflowStopped = await waitIdle();
  const recorderAfter = await attempt("recorder_start", () =>
    invoke("recorder_start", { recordKeys: false }),
  );
  await sleep(300);
  out.recorderAfterRelease = {
    start: recorderAfter,
    state: (await invoke("recorder_status", {})).state,
  };
  await invoke("recorder_stop", {});
  await sleep(400);

  // --- Clicker holds the lease, workflow start rejected. The clicker runs with a
  // 5 s interval so at most one click is sent before it is stopped.
  const clickerStart = await attempt("clicker_start", () =>
    invoke("clicker_start", { config: clickerConfig }),
  );
  await sleep(250);
  out.clickerHolding = {
    start: clickerStart,
    state: (await invoke("clicker_status", {})).state,
  };
  out.clickerVsWorkflow = await attempt("workflow_run", () =>
    invoke("workflow_run", { document: leaseDoc }),
  );
  await invoke("clicker_stop", {});
  await sleep(500);
  out.clickerStopped = (await invoke("clicker_status", {})).state;

  // --- Key Presser holds the lease, workflow start rejected (reverse direction).
  const keyStart = await attempt("key_presser_start", () =>
    invoke("key_presser_start", { request: { ...keyRequest, repeatCount: 1 } }),
  );
  await sleep(250);
  out.keyHolding = {
    start: keyStart,
    state: (await invoke("key_presser_status", {})).state,
  };
  out.keyVsWorkflow = await attempt("workflow_run", () =>
    invoke("workflow_run", { document: leaseDoc }),
  );
  await invoke("key_presser_stop", {});
  await sleep(500);
  out.keyStopped = (await invoke("key_presser_status", {})).state;

  out.finalWorkflow = (await wf()).state;
  return JSON.stringify(out);
})();
