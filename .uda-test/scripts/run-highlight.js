// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (what, fn, timeout = 8000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (fn()) return;
      if (Date.now() > deadline)
        throw new Error("timed out waiting for " + what);
      await sleep(80);
    }
  };
  const click = (id) => {
    const el = $(id);
    if (!el) throw new Error("missing " + id);
    if (el.disabled) throw new Error(id + " disabled");
    el.click();
  };
  const status = () => window.__TAURI_INTERNALS__.invoke("workflow_status", {});
  const out = {};

  click("wf-open-Accept lease hold");
  await waitFor(
    "open",
    () =>
      $("wf-name")?.value === "Accept lease hold" &&
      $("wf-run") &&
      !$("wf-run").disabled,
  );

  const before = {
    runDisabled: $("wf-run").disabled,
    stopDisabled: $("wf-stop").disabled,
  };
  click("wf-run");
  await waitFor(
    "running",
    () => $("wf-status")?.getAttribute("data-state") === "running",
  );
  await sleep(300);
  out.duringRun = {
    status: $("wf-status").getAttribute("data-state"),
    activeNodeLabel: $("wf-active-node").textContent.trim(),
    highlighted: document.querySelectorAll(
      ".react-flow__node [data-active='true']",
    ).length,
    runDisabled: $("wf-run").disabled,
    stopDisabled: $("wf-stop").disabled,
    progress: $("wf-progress").textContent.trim(),
  };
  out.before = before;

  click("wf-stop");
  await waitFor("stopped", () =>
    ["stopped", "completed"].includes(
      $("wf-status")?.getAttribute("data-state"),
    ),
  );
  const after = await status();
  out.afterStop = {
    status: $("wf-status").getAttribute("data-state"),
    highlighted: document.querySelectorAll(
      ".react-flow__node [data-active='true']",
    ).length,
    runDisabled: $("wf-run").disabled,
    stopDisabled: $("wf-stop").disabled,
    progress: $("wf-progress").textContent.trim(),
    backend: after.state,
  };
  return JSON.stringify(out);
})();
