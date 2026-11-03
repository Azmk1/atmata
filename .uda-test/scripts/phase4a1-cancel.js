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
  const document = {
    schemaVersion: 1,
    id: "m-phase4a1-cancel",
    name: "Phase 4A.1 cancellation",
    createdAt: "2026-10-31T00:00:00Z",
    modifiedAt: "2026-10-31T00:00:00Z",
    events: [
      { delayMs: 0, type: "mouseMove", mode: "window", x: 100, y: 100 },
      { delayMs: 0, type: "keyDown", key: "H" },
      { delayMs: 5000, type: "keyUp", key: "H" },
    ],
  };
  await invoke("macro_play", {
    document,
    repeatCount: 1,
    speed: 1,
    startDelayMs: 0,
  });
  await sleep(350);
  const requested = Date.now();
  await invoke("macro_stop_playback");
  let status;
  const deadline = Date.now() + 3000;
  do {
    await sleep(5);
    status = await invoke("macro_playback_status");
  } while (
    ["running", "paused", "stopping"].includes(status.state) &&
    Date.now() < deadline
  );
  return JSON.stringify({
    state: status.state,
    message: status.message,
    stats: status.stats,
    cancelLatencyMs: Date.now() - requested,
    requestedAt: new Date(requested).toISOString(),
  });
})();
