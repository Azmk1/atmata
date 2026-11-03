// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = (id) => {
    const el = $(id);
    if (!el) throw new Error("missing " + id);
    el.click();
  };
  const nodes = () => document.querySelectorAll(".react-flow__node").length;
  const read = (id) => ($(id) ? $(id).textContent.trim() : null);

  // Start from the known-good saved workflow, opened through the library.
  click("wf-open-Accept macro composition");
  await sleep(800);
  const opened = {
    nodes: nodes(),
    name: $("wf-name").value,
    error: read("wf-error"),
  };

  // Remove the Start node through the real inspector, as a user would.
  const startNode = $("wf-node-start");
  startNode.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  startNode.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  startNode.click();
  await sleep(300);
  click("wf-node-delete");
  await sleep(300);
  const afterDelete = { nodes: nodes(), inspector: read("wf-inspector-empty") };

  // Run: the backend must reject before any input.
  click("wf-run");
  await sleep(700);
  const afterRun = {
    error: read("wf-error"),
    status: $("wf-status") ? $("wf-status").getAttribute("data-state") : null,
    activeNodes: document.querySelectorAll(
      ".react-flow__node [data-active='true']",
    ).length,
  };

  // Restore the saved workflow so the later tests start clean.
  click("wf-open-Accept macro composition");
  await sleep(600);
  return JSON.stringify({
    opened,
    afterDelete,
    afterRun,
    restored: { nodes: nodes(), name: $("wf-name").value },
  });
})();
