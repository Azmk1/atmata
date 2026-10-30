(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const pos = (x, y) => ({ x, y });
  const make = (count) => {
    const nodes = [{ id: "start-1", type: "start", position: pos(0, 0) }];
    const edges = [];
    for (let i = 0; i < count; i++) {
      nodes.push({
        id: "n-" + i,
        type: "delay",
        durationMs: 1,
        position: pos((i % 10) * 220, Math.floor(i / 10) * 130),
      });
      edges.push({
        id: "e-" + i,
        source: i === 0 ? "start-1" : "n-" + (i - 1),
        target: "n-" + i,
        sourcePort: "next",
        targetPort: "next",
      });
    }
    nodes.push({ id: "end-1", type: "end", position: pos(0, 0) });
    edges.push({
      id: "e-end",
      source: count === 0 ? "start-1" : "n-" + (count - 1),
      target: "end-1",
      sourcePort: "next",
      targetPort: "next",
    });
    return {
      schemaVersion: 2,
      id: "w-3b2-size-" + count,
      name: "3B2 size " + count,
      createdAt: "2026-10-30T05:00:00Z",
      modifiedAt: "2026-10-30T05:00:00Z",
      variables: [],
      nodes,
      edges,
    };
  };
  const out = [];
  for (const count of [50, 100]) {
    const doc = make(count);
    const check = await invoke("workflow_check", { document: doc });
    await invoke("workflow_save", { document: doc });
    const loaded = await invoke("workflow_load", { id: doc.id });
    out.push({
      count,
      nodes: loaded.nodes.length,
      edges: loaded.edges.length,
      check,
    });
  }
  return JSON.stringify(out);
})();
