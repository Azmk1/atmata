// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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
  const base = (id, name, nodes, edges, variables = []) => ({
    schemaVersion: 2,
    id,
    name,
    createdAt: "2026-10-30T03:00:00Z",
    modifiedAt: "2026-10-30T03:00:00Z",
    variables,
    nodes,
    edges,
  });
  const start = { id: "start-1", type: "start", position: at(80, 160) };
  const end = { id: "end-1", type: "end", position: at(960, 160) };

  const nested = base(
    "w-3b1-nested-loop",
    "3B1 nested loop fixture",
    [
      start,
      end,
      {
        id: "l-outer",
        type: "loop",
        mode: { type: "count", count: 2 },
        position: at(300, 200),
      },
      {
        id: "l-inner",
        type: "loop",
        mode: { type: "count", count: 2 },
        position: at(500, 200),
      },
      {
        id: "k-e",
        type: "keyPress",
        combo: "E",
        holdMs: 20,
        count: 1,
        intervalMs: 100,
        position: at(700, 200),
      },
    ],
    [
      edge("e1", "start-1", "l-outer"),
      edge("e2", "l-outer", "l-inner", "body"),
      edge("e3", "l-inner", "k-e", "body"),
      edge("e4", "k-e", "l-inner", "next", "body"),
      edge("e5", "l-inner", "l-outer", "exit", "body"),
      edge("e6", "l-outer", "end-1", "exit"),
    ],
  );

  const rejoin = base(
    "w-3b1-rejoin",
    "3B1 branch rejoin fixture",
    [
      start,
      end,
      {
        id: "cond",
        type: "condition",
        condition: {
          left: { source: "variable", name: "flag" },
          op: "isTrue",
        },
        position: at(260, 200),
      },
      {
        id: "k-e",
        type: "keyPress",
        combo: "E",
        holdMs: 20,
        count: 1,
        intervalMs: 100,
        position: at(450, 120),
      },
      {
        id: "k-q",
        type: "keyPress",
        combo: "Q",
        holdMs: 20,
        count: 1,
        intervalMs: 100,
        position: at(450, 300),
      },
      {
        id: "join",
        type: "delay",
        durationMs: 150,
        position: at(700, 200),
      },
    ],
    [
      edge("e1", "start-1", "cond"),
      edge("e2", "cond", "k-e", "true"),
      edge("e3", "cond", "k-q", "false"),
      edge("e4", "k-e", "join"),
      edge("e5", "k-q", "join"),
      edge("e6", "join", "end-1"),
    ],
    [
      {
        name: "flag",
        kind: "boolean",
        initial: { type: "boolean", value: true },
      },
    ],
  );

  const run = async (doc) => {
    await invoke("workflow_run", { document: doc });
    let status = await invoke("workflow_status", {});
    const deadline = Date.now() + 15000;
    while (
      ["running", "stopping"].includes(status.state) &&
      Date.now() < deadline
    ) {
      await sleep(20);
      status = await invoke("workflow_status", {});
    }
    return {
      state: status.state,
      message: status.message,
      step: status.progress.step,
      branch: status.progress.branch,
      variables: status.progress.variables,
      trace: status.progress.trace.map((t) => ({
        step: t.step,
        nodeId: t.nodeId,
        event: t.event,
      })),
    };
  };

  const results = {};
  await invoke("workflow_save", { document: nested });
  results.nested = await run(nested);
  await sleep(300);

  await invoke("workflow_save", { document: rejoin });
  results.rejoinTrue = await run(rejoin);
  await sleep(300);
  const rejoinFalse = {
    ...rejoin,
    variables: [
      {
        name: "flag",
        kind: "boolean",
        initial: { type: "boolean", value: false },
      },
    ],
  };
  await invoke("workflow_save", { document: rejoinFalse });
  results.rejoinFalse = await run(rejoinFalse);
  return JSON.stringify(results);
})();
