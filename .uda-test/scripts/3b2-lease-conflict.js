// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const t0 = performance.now();
  $("wf-run").click();
  await sleep(120);
  let leaseError = null;
  let started = false;
  try {
    await invoke("clicker_start", {
      config: {
        button: "left",
        intervalMs: 100,
        repeatMode: "count",
        repeatCount: 2,
        startDelayMs: 0,
        positionMode: "fixed",
        x: 470,
        y: 400,
      },
    });
    started = true;
  } catch (e) {
    leaseError = e && (e.message || String(e));
  }
  const during = await invoke("workflow_status", {});
  const clicker = await invoke("clicker_status", {});
  $("wf-stop").click();
  const stopAt = performance.now();
  let stopped = null;
  for (let i = 0; i < 300; i++) {
    await sleep(5);
    const s = await invoke("workflow_status", {});
    if (
      s.state === "stopped" ||
      s.state === "failed" ||
      s.state === "completed"
    ) {
      stopped = {
        state: s.state,
        ms: Math.round(performance.now() - stopAt),
        step: s.progress.step,
      };
      break;
    }
  }
  await sleep(400);
  const after = await invoke("workflow_status", {});
  const clickerAfter = await invoke("clicker_status", {});
  return JSON.stringify({
    during: {
      state: during.state,
      node: during.progress.nodeId,
      elapsedMs: during.progress.elapsedMs,
    },
    clickerStarted: started,
    leaseError,
    clickerState: clicker.state ?? clicker,
    clickerAfter: clickerAfter.state ?? clickerAfter,
    stop: stopped,
    final: {
      state: after.state,
      step: after.progress.step,
      completed: after.progress.completed,
    },
    ui: {
      status: document
        .querySelector("[data-testid=wf-status]")
        ?.textContent.trim(),
    },
  });
})();
