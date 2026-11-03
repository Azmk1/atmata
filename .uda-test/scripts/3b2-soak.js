// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = await invoke("workflow_load", { id: "w-3b2-soak-input-free" });

  const waitIdle = async (deadlineMs = 10000) => {
    const deadline = Date.now() + deadlineMs;
    let s = await invoke("workflow_status", {});
    while (["running", "stopping"].includes(s.state) && Date.now() < deadline) {
      await sleep(5);
      s = await invoke("workflow_status", {});
    }
    return s;
  };
  const runOne = async (cmd) => {
    const t0 = performance.now();
    await invoke(cmd, { document: doc });
    const s = await waitIdle();
    return {
      state: s.state,
      mode: s.mode,
      completed: s.progress.completed,
      step: s.progress.step,
      elapsedMs: s.progress.elapsedMs,
      wallMs: Math.round(performance.now() - t0),
      traceLen: s.progress.trace.length,
    };
  };

  // Warm-up: first-run allocations should not be counted as growth.
  for (let i = 0; i < 2; i++) await runOne("workflow_simulate");
  for (let i = 0; i < 2; i++) await runOne("workflow_run");

  const simStarted = performance.now();
  const sims = [];
  for (let i = 0; i < 50; i++) sims.push(await runOne("workflow_simulate"));
  const simElapsed = Math.round(performance.now() - simStarted);

  const realStarted = performance.now();
  const reals = [];
  for (let i = 0; i < 20; i++) reals.push(await runOne("workflow_run"));
  const realElapsed = Math.round(performance.now() - realStarted);

  const final = await invoke("workflow_status", {});
  // The input lease must be free after the burst: a real clicker start has to work.
  let leaseError = null;
  try {
    await invoke("clicker_start", {
      config: {
        button: "left",
        intervalMs: 100,
        repeatMode: "count",
        repeatCount: 1,
        startDelayMs: 0,
        positionMode: "fixed",
        x: 470,
        y: 400,
      },
    });
    await invoke("clicker_stop", {});
  } catch (e) {
    leaseError = e && (e.message || String(e));
  }
  return JSON.stringify({
    simulations: {
      count: sims.length,
      states: [...new Set(sims.map((r) => r.state))],
      modes: [...new Set(sims.map((r) => r.mode))],
      completed: [...new Set(sims.map((r) => r.completed))],
      maxWallMs: Math.max(...sims.map((r) => r.wallMs)),
      totalMs: simElapsed,
    },
    reals: {
      count: reals.length,
      states: [...new Set(reals.map((r) => r.state))],
      modes: [...new Set(reals.map((r) => r.mode))],
      completed: [...new Set(reals.map((r) => r.completed))],
      maxWallMs: Math.max(...reals.map((r) => r.wallMs)),
      totalMs: realElapsed,
    },
    final: {
      state: final.state,
      step: final.progress.step,
      traceLen: final.progress.trace.length,
    },
    leaseError,
  });
})();
