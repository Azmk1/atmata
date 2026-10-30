(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const list = await invoke("workflow_list", {});
  if (list.some((w) => w.name === "3B2 long simulation"))
    return JSON.stringify({ existing: true });
  const pos = (x, y) => ({ x, y });
  const doc = {
    schemaVersion: 2,
    id: "w-3b2-long-simulation",
    name: "3B2 long simulation",
    createdAt: "2026-10-30T04:10:00Z",
    modifiedAt: "2026-10-30T04:10:00Z",
    variables: [],
    nodes: [
      { id: "start-1", type: "start", position: pos(40, 200) },
      {
        id: "outer",
        type: "loop",
        mode: { type: "count", count: 1000 },
        position: pos(220, 200),
      },
      {
        id: "inner",
        type: "loop",
        mode: { type: "count", count: 1000 },
        position: pos(440, 80),
      },
      { id: "wait-1", type: "delay", durationMs: 1, position: pos(660, 10) },
      { id: "end-1", type: "end", position: pos(660, 320) },
    ],
    edges: [
      {
        id: "e-start-outer",
        source: "start-1",
        target: "outer",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e-outer-inner",
        source: "outer",
        target: "inner",
        sourcePort: "body",
        targetPort: "next",
      },
      {
        id: "e-inner-wait",
        source: "inner",
        target: "wait-1",
        sourcePort: "body",
        targetPort: "next",
      },
      {
        id: "e-wait-inner",
        source: "wait-1",
        target: "inner",
        sourcePort: "next",
        targetPort: "body",
      },
      {
        id: "e-inner-outer",
        source: "inner",
        target: "outer",
        sourcePort: "exit",
        targetPort: "body",
      },
      {
        id: "e-outer-end",
        source: "outer",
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
