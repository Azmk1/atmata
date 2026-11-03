// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const read = () => ({
    state: $("wf-status") ? $("wf-status").getAttribute("data-state") : null,
    label: $("wf-status") ? $("wf-status").textContent.trim() : null,
    active: $("wf-active-node") ? $("wf-active-node").textContent.trim() : null,
    progress: $("wf-progress") ? $("wf-progress").textContent.trim() : null,
    message: $("wf-status-message")
      ? $("wf-status-message").textContent.trim()
      : null,
    error: $("wf-error") ? $("wf-error").textContent.trim() : null,
  });
  const run = $("wf-run");
  if (!run) throw new Error("no Run button");
  if (run.disabled)
    throw new Error("Run is disabled: " + JSON.stringify(read()));
  const t0 = Date.now();
  run.click();
  const transitions = [];
  let last = null;
  const deadline = t0 + 12000;
  while (Date.now() < deadline) {
    const now = read();
    const key = [now.state, now.active, now.progress, now.error].join("|");
    if (key !== last) {
      transitions.push({ at: Date.now() - t0, ...now });
      last = key;
    }
    if (
      now.state &&
      now.state !== "running" &&
      now.state !== "stopping" &&
      transitions.length > 1
    )
      break;
    await sleep(40);
  }
  return JSON.stringify({ t0, transitions, final: read() });
})();
