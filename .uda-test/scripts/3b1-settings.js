(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const settings = await invoke("settings_get", {});
  return JSON.stringify({
    emergencyStopShortcut: settings.emergencyStopShortcut,
    startWorkflowShortcut: settings.startWorkflowShortcut,
    stopWorkflowShortcut: settings.stopWorkflowShortcut,
    toggleWorkflowShortcut: settings.toggleWorkflowShortcut,
    hotkeyWorkflowId: settings.hotkeyWorkflowId,
    hotkeyError: await invoke("hotkey_status", {}),
    safety: await invoke("input_safety_status", {}),
    workflow: await invoke("workflow_status", {}),
  });
})();
