(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const windows = await invoke("input_safety_list", {});
  const target = windows.find((w) => w.title === "UDA Key Target (test)");
  if (!target) {
    return JSON.stringify({
      error: "controlled target not found",
      titles: windows.map((w) => w.title),
    });
  }
  const status = await invoke("input_safety_lock", { hwnd: target.hwnd });
  return JSON.stringify({ target, status });
})();
