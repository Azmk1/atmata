(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const list = await invoke("workflow_list", {});
  if (list.some((w) => w.id === "w-3b2-soak-input-free"))
    return JSON.stringify({ existing: true });
  const pos = (x, y) => ({ x, y });
  const doc = {
    schemaVersion: 2,
    id: "w-3b2-soak-input-free",
    name: "3B2 soak input-free",
    createdAt: "2026-10-30T05:10:00Z",
    modifiedAt: "2026-10-30T05:10:00Z",
    variables: [],
    nodes: [
      { id: "start-1", type: "start", position: pos(40, 180) },
      {
        id: "loop-1",
        type: "loop",
        mode: { type: "count", count: 10 },
        position: pos(230, 180),
      },
      { id: "wait-1", type: "delay", durationMs: 1, position: pos(440, 80) },
      { id: "end-1", type: "end", position: pos(440, 300) },
    ],
    edges: [
      {
        id: "e-start-loop",
        source: "start-1",
        target: "loop-1",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e-body-wait",
        source: "loop-1",
        target: "wait-1",
        sourcePort: "body",
        targetPort: "next",
      },
      {
        id: "e-wait-body",
        source: "wait-1",
        target: "loop-1",
        sourcePort: "next",
        targetPort: "body",
      },
      {
        id: "e-exit-end",
        source: "loop-1",
        target: "end-1",
        sourcePort: "exit",
        targetPort: "next",
      },
    ],
  };
  const check = await invoke("workflow_check", { document: doc });
  if (check) return JSON.stringify({ created: false, check });
  await invoke("workflow_save", { document: doc });
  return JSON.stringify({ created: true });
})();
