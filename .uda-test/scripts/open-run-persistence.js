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
      await sleep(120);
    }
  };
  await waitFor(
    "open button",
    () =>
      $("wf-open-Accept persistence") &&
      !$("wf-open-Accept persistence").disabled,
  );
  $("wf-open-Accept persistence").click();
  await waitFor(
    "loaded",
    () =>
      $("wf-name")?.value === "Accept persistence" &&
      $("wf-run") &&
      !$("wf-run").disabled,
  );
  const opened = {
    name: $("wf-name").value,
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
  };
  $("wf-run").click();
  const deadline = Date.now() + 8000;
  let status = await window.__TAURI_INTERNALS__.invoke("workflow_status", {});
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() < deadline
  ) {
    await sleep(50);
    status = await window.__TAURI_INTERNALS__.invoke("workflow_status", {});
  }
  return JSON.stringify({
    opened,
    finalState: status.state,
    completed: status.progress.completed,
    total: status.progress.total,
    activeNodes: document.querySelectorAll(
      ".react-flow__node [data-active='true']",
    ).length,
  });
})();
