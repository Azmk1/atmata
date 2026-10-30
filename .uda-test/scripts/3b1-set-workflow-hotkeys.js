(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const settings = await invoke("settings_get", {});
  settings.startWorkflowShortcut = "Ctrl+Shift+F9";
  settings.stopWorkflowShortcut = "Ctrl+Shift+F10";
  settings.toggleWorkflowShortcut = "Ctrl+Shift+F11";
  await invoke("settings_save", { settings });
  return JSON.stringify({
    start: settings.startWorkflowShortcut,
    stop: settings.stopWorkflowShortcut,
    toggle: settings.toggleWorkflowShortcut,
    hotkeyError: await invoke("hotkey_status", {}),
  });
})();
