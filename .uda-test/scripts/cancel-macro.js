(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const doc = await invoke("workflow_load", { id: "w-accept-cancel-macro" });
  await invoke("workflow_run", { document: doc });
  // The macro holds Q from ~0 ms to ~2500 ms. Stop well inside that hold.
  await sleep(900);
  const stopIssued = new Date().toISOString();
  await invoke("workflow_stop", {});
  let status = await invoke("workflow_status", {});
  const deadline = Date.now() + 3000;
  while (
    ["running", "stopping"].includes(status.state) &&
    Date.now() < deadline
  ) {
    await sleep(10);
    status = await invoke("workflow_status", {});
  }
  return JSON.stringify({
    stopIssued,
    state: status.state,
    activeProgress: status.progress,
    message: status.message,
  });
})();
