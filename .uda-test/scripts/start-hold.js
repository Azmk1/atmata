(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const doc = await invoke("workflow_load", { id: "w-accept-hold" });
  await invoke("workflow_run", { document: doc });
  return JSON.stringify({ started: true });
})();
