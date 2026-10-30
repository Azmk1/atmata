(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const list = await invoke("workflow_list", {});
  if (list.some((w) => w.name === "3B2 simulation fixture")) {
    return JSON.stringify({ existing: true });
  }
  const macros = await invoke("macro_list", {});
  const macro = macros.find((m) => m.name === "WF mixed input");
  if (!macro) throw new Error("WF mixed input macro missing");
  const pos = (x, y) => ({ x, y });
  const doc = {
    schemaVersion: 2,
    id: "w-3b2-simulation-fixture",
    name: "3B2 simulation fixture",
    createdAt: "2026-10-30T04:00:00Z",
    modifiedAt: "2026-10-30T04:00:00Z",
    variables: [
      {
        name: "counter",
        kind: "number",
        initial: { type: "number", value: 0 },
      },
    ],
    nodes: [
      { id: "start-1", type: "start", position: pos(40, 180) },
      {
        id: "set-1",
        type: "setVariable",
        name: "counter",
        value: { type: "number", value: 0 },
        position: pos(230, 180),
      },
      {
        id: "loop-1",
        type: "loop",
        mode: { type: "count", count: 3 },
        position: pos(430, 180),
      },
      {
        id: "macro-1",
        type: "runMacro",
        macroId: macro.id,
        repeatCount: 1,
        speed: 1,
        position: pos(650, 60),
      },
      {
        id: "cond-1",
        type: "condition",
        condition: {
          left: { source: "variable", name: "counter" },
          op: "lt",
          right: { source: "literal", value: { type: "number", value: 10 } },
        },
        position: pos(860, 60),
      },
      {
        id: "inc-1",
        type: "incrementVariable",
        name: "counter",
        by: 1,
        position: pos(1060, 20),
      },
      { id: "join-1", type: "delay", durationMs: 10, position: pos(1240, 160) },
      { id: "end-1", type: "end", position: pos(1420, 180) },
    ],
    edges: [
      {
        id: "e-start-set",
        source: "start-1",
        target: "set-1",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e-set-loop",
        source: "set-1",
        target: "loop-1",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e-body-macro",
        source: "loop-1",
        target: "macro-1",
        sourcePort: "body",
        targetPort: "next",
      },
      {
        id: "e-macro-cond",
        source: "macro-1",
        target: "cond-1",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e-cond-true",
        source: "cond-1",
        target: "inc-1",
        sourcePort: "true",
        targetPort: "next",
      },
      {
        id: "e-cond-false",
        source: "cond-1",
        target: "join-1",
        sourcePort: "false",
        targetPort: "next",
      },
      {
        id: "e-inc-join",
        source: "inc-1",
        target: "join-1",
        sourcePort: "next",
        targetPort: "next",
      },
      {
        id: "e-join-loop",
        source: "join-1",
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
  const loaded = await invoke("workflow_load", { id: doc.id });
  return JSON.stringify({
    created: true,
    macro: macro.id,
    nodes: loaded.nodes.length,
    edges: loaded.edges.length,
  });
})();
