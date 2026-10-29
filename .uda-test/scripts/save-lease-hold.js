(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const doc = {
    schemaVersion: 1,
    id: "w-accept-lease",
    name: "Accept lease hold",
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "d-1",
        type: "delay",
        durationMs: 15000,
        position: { x: 280, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 480, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start-1", target: "d-1" },
      { id: "e2", source: "d-1", target: "end-1" },
    ],
  };
  await invoke("workflow_save", { document: doc });
  const list = await invoke("workflow_list", {});
  return JSON.stringify(list.map((w) => ({ id: w.id, name: w.name })));
})();
