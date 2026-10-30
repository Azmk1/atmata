(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const at = (x, y) => ({ x, y });
  const edge = (
    id,
    source,
    target,
    sourcePort = "next",
    targetPort = "next",
  ) => ({
    id,
    source,
    target,
    sourcePort,
    targetPort,
  });
  const start = { id: "start-1", type: "start", position: at(80, 160) };
  const end = { id: "end-1", type: "end", position: at(760, 160) };
  const base = (id, name, nodes, edges) => ({
    schemaVersion: 2,
    id,
    name,
    createdAt: "2026-10-30T03:30:00Z",
    modifiedAt: "2026-10-30T03:30:00Z",
    variables: [],
    nodes,
    edges,
  });
  const loop = (count) => ({
    id: "loop",
    type: "loop",
    mode: { type: "count", count },
    position: at(300, 200),
  });

  const long = base(
    "w-3b1-cancel-long",
    "3B1 cancel long fixture",
    [
      start,
      end,
      loop(1000),
      {
        id: "delay",
        type: "delay",
        durationMs: 200,
        position: at(500, 200),
      },
    ],
    [
      edge("e1", "start-1", "loop"),
      edge("e2", "loop", "delay", "body"),
      edge("e3", "delay", "loop", "next", "body"),
      edge("e4", "loop", "end-1", "exit"),
    ],
  );

  const hold = (combo) =>
    base(
      `w-3b1-hold-${combo.toLowerCase()}`,
      `3B1 hold ${combo} fixture`,
      [
        start,
        end,
        loop(5),
        {
          id: "key",
          type: "keyPress",
          combo,
          holdMs: 1000,
          count: 1,
          intervalMs: 100,
          position: at(500, 200),
        },
      ],
      [
        edge("e1", "start-1", "loop"),
        edge("e2", "loop", "key", "body"),
        edge("e3", "key", "loop", "next", "body"),
        edge("e4", "loop", "end-1", "exit"),
      ],
    );

  const waitTarget = base(
    "w-3b1-wait-target",
    "3B1 wait target fixture",
    [
      start,
      end,
      {
        id: "delay",
        type: "delay",
        durationMs: 1500,
        position: at(280, 200),
      },
      {
        id: "click",
        type: "mouseClick",
        button: "left",
        x: 500,
        y: 430,
        count: 1,
        intervalMs: 100,
        position: at(500, 200),
      },
    ],
    [
      edge("e1", "start-1", "delay"),
      edge("e2", "delay", "click"),
      edge("e3", "click", "end-1"),
    ],
  );

  const delays = [];
  for (let i = 0; i < 190; i++) {
    delays.push({
      id: `d-${i}`,
      type: "delay",
      durationMs: 0,
      position: at(400 + (i % 10) * 20, 200 + Math.floor(i / 10) * 20),
    });
  }
  const steps = base(
    "w-3b1-max-steps",
    "3B1 max steps fixture",
    [start, end, loop(1000), ...delays],
    [
      edge("e1", "start-1", "loop"),
      edge("e2", "loop", "d-0", "body"),
      ...delays
        .slice(0, -1)
        .map((node, i) => edge(`ed-${i}`, node.id, `d-${i + 1}`)),
      edge("e3", "d-189", "loop", "next", "body"),
      edge("e4", "loop", "end-1", "exit"),
    ],
  );

  const saved = [];
  for (const document of [long, hold("E"), hold("Q"), waitTarget, steps]) {
    await invoke("workflow_save", { document });
    saved.push({ id: document.id, name: document.name });
  }
  return JSON.stringify(saved);
})();
