// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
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
  const delay = (id, ms = 1) => ({
    id,
    type: "delay",
    durationMs: ms,
    position: at(400, 160),
  });
  const key = (id, combo) => ({
    id,
    type: "keyPress",
    combo,
    holdMs: 20,
    count: 1,
    intervalMs: 100,
    position: at(400, 160),
  });
  const loop = (id, count) => ({
    id,
    type: "loop",
    mode: { type: "count", count },
    position: at(300, 200),
  });
  const doc = (id, nodes, edges, variables = []) => ({
    schemaVersion: 2,
    id,
    name: `bad ${id}`,
    createdAt: "2026-10-30T03:10:00Z",
    modifiedAt: "2026-10-30T03:10:00Z",
    variables,
    nodes,
    edges,
  });

  const cases = [];
  cases.push([
    "uncontrolled cycle",
    doc(
      "w-bad-cycle-3b1",
      [
        start,
        {
          id: "cond",
          type: "condition",
          condition: {
            left: {
              source: "literal",
              value: { type: "boolean", value: true },
            },
            op: "isTrue",
          },
          position: at(260, 200),
        },
        delay("cycle-delay"),
        end,
      ],
      [
        edge("e1", "start-1", "cond"),
        edge("e2", "cond", "cycle-delay", "true"),
        edge("e3", "cond", "end-1", "false"),
        edge("e4", "cycle-delay", "cond"),
      ],
    ),
  ]);

  cases.push([
    "invalid loop back-edge",
    doc(
      "w-bad-loop-back-3b1",
      [start, end, loop("loop", 2), delay("body-delay")],
      [
        edge("e1", "start-1", "loop"),
        edge("e2", "loop", "body-delay", "body"),
        edge("e3", "body-delay", "loop"),
        edge("e4", "loop", "end-1", "exit"),
      ],
    ),
  ]);

  cases.push([
    "missing branch output",
    doc(
      "w-bad-branch-3b1",
      [
        start,
        end,
        {
          id: "cond",
          type: "condition",
          condition: {
            left: {
              source: "literal",
              value: { type: "boolean", value: true },
            },
            op: "isTrue",
          },
          position: at(260, 200),
        },
        key("k-e", "E"),
      ],
      [
        edge("e1", "start-1", "cond"),
        edge("e2", "cond", "k-e", "true"),
        edge("e3", "k-e", "end-1"),
      ],
    ),
  ]);

  cases.push([
    "duplicate output connection",
    doc(
      "w-bad-duplicate-out-3b1",
      [
        start,
        end,
        {
          id: "cond",
          type: "condition",
          condition: {
            left: {
              source: "literal",
              value: { type: "boolean", value: true },
            },
            op: "isTrue",
          },
          position: at(260, 200),
        },
        key("k-a", "E"),
        key("k-b", "Q"),
      ],
      [
        edge("e1", "start-1", "cond"),
        edge("e2", "cond", "k-a", "true"),
        edge("e3", "cond", "k-b", "true"),
        edge("e4", "cond", "end-1", "false"),
        edge("e5", "k-a", "end-1"),
        edge("e6", "k-b", "end-1"),
      ],
    ),
  ]);

  cases.push([
    "undefined variable",
    doc(
      "w-bad-undefined-var-3b1",
      [
        start,
        end,
        {
          id: "cond",
          type: "condition",
          condition: {
            left: { source: "variable", name: "missing" },
            op: "isTrue",
          },
          position: at(260, 200),
        },
        key("k-e", "E"),
        key("k-q", "Q"),
      ],
      [
        edge("e1", "start-1", "cond"),
        edge("e2", "cond", "k-e", "true"),
        edge("e3", "cond", "k-q", "false"),
        edge("e4", "k-e", "end-1"),
        edge("e5", "k-q", "end-1"),
      ],
    ),
  ]);

  cases.push([
    "invalid operand types",
    doc(
      "w-bad-types-3b1",
      [
        start,
        end,
        {
          id: "cond",
          type: "condition",
          condition: {
            left: { source: "literal", value: { type: "number", value: 1 } },
            op: "eq",
            right: {
              source: "literal",
              value: { type: "string", value: "one" },
            },
          },
          position: at(260, 200),
        },
        key("k-e", "E"),
        key("k-q", "Q"),
      ],
      [
        edge("e1", "start-1", "cond"),
        edge("e2", "cond", "k-e", "true"),
        edge("e3", "cond", "k-q", "false"),
        edge("e4", "k-e", "end-1"),
        edge("e5", "k-q", "end-1"),
      ],
    ),
  ]);

  cases.push([
    "unreachable executable node",
    doc(
      "w-bad-unreachable-3b1",
      [start, delay("reachable"), delay("orphan"), end],
      [edge("e1", "start-1", "reachable"), edge("e2", "reachable", "end-1")],
    ),
  ]);

  cases.push([
    "missing End",
    doc(
      "w-bad-noend-3b1",
      [start, delay("only")],
      [edge("e1", "start-1", "only")],
    ),
  ]);

  cases.push([
    "invalid iteration limit",
    doc(
      "w-bad-loop-limit-3b1",
      [start, end, loop("loop", 1001), delay("body-delay")],
      [
        edge("e1", "start-1", "loop"),
        edge("e2", "loop", "body-delay", "body"),
        edge("e3", "body-delay", "loop", "next", "body"),
        edge("e4", "loop", "end-1", "exit"),
      ],
    ),
  ]);

  const results = [];
  for (const [name, document] of cases) {
    let run;
    try {
      await invoke("workflow_run", { document });
      run = { accepted: true };
    } catch (err) {
      run = { accepted: false, error: err && (err.message || String(err)) };
    }
    const status = await invoke("workflow_status", {});
    results.push({ case: name, ...run, state: status.state });
  }

  let malformed;
  try {
    await invoke("workflow_import", { json: '{"schemaVersion":2,' });
    malformed = { accepted: true };
  } catch (err) {
    malformed = { accepted: false, error: err && (err.message || String(err)) };
  }

  let unsupported;
  try {
    await invoke("workflow_import", {
      json: JSON.stringify({
        schemaVersion: 99,
        id: "w-future-schema",
        name: "future",
        createdAt: "2026-10-30T03:10:00Z",
        modifiedAt: "2026-10-30T03:10:00Z",
        nodes: [],
        edges: [],
      }),
    });
    unsupported = { accepted: true };
  } catch (err) {
    unsupported = {
      accepted: false,
      error: err && (err.message || String(err)),
    };
  }

  return JSON.stringify({ results, malformed, unsupported });
})();
