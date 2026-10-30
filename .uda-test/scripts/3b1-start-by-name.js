(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const list = await invoke("workflow_list", {});
  const summary = list.find((w) => w.name === window.__WF_NAME);
  if (!summary) throw new Error(`workflow not found: ${window.__WF_NAME}`);
  const doc = await invoke("workflow_load", { id: summary.id });
  await invoke("workflow_run", { document: doc });
  const status = await invoke("workflow_status", {});
  return JSON.stringify({ workflow: doc.name, state: status.state });
})();
