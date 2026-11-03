// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args = {}) =>
    window.__TAURI_INTERNALS__.invoke(cmd, args);
  const windows = await invoke("input_safety_list");
  const target = windows.find(
    (item) => item.title === "UDA Key Target (test)" && item.available,
  );
  if (!target) throw new Error("approved target is not available");
  const lock = await invoke("input_safety_lock", { hwnd: target.hwnd });
  const document = {
    schemaVersion: 1,
    id: "m-phase4a1-gap",
    name: "Phase 4A.1 move gap",
    createdAt: "2026-10-31T00:00:00Z",
    modifiedAt: "2026-10-31T00:00:00Z",
    events: [
      { delayMs: 0, type: "mouseMove", mode: "window", x: 100, y: 100 },
      { delayMs: 1500, type: "mouseDown", button: "left" },
      { delayMs: 0, type: "mouseUp", button: "left" },
    ],
  };
  await invoke("macro_save", { document });
  await invoke("macro_play", {
    document,
    repeatCount: 1,
    speed: 1,
    startDelayMs: 0,
  });
  return JSON.stringify({
    target: { hwnd: target.hwnd, pid: target.pid },
    lockForeground: lock.target.foreground,
    started: true,
    delayBeforePressMs: 1500,
  });
})();
