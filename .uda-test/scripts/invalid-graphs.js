// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const base = (id, name, nodes, edges) => ({
    schemaVersion: 1,
    id,
    name,
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes,
    edges,
  });
  const pos = (x) => ({ x, y: 160 });
  const start = (id = "start-1") => ({ id, type: "start", position: pos(80) });
  const end = (id = "end-1") => ({ id, type: "end", position: pos(680) });
  const click = (id = "c-1", x = 400, y = 400) => ({
    id,
    type: "mouseClick",
    button: "left",
    x,
    y,
    count: 1,
    intervalMs: 100,
    position: pos(280),
  });
  const delay = (id = "d-1") => ({
    id,
    type: "delay",
    durationMs: 500,
    position: pos(480),
  });
  const e = (id, source, target) => ({ id, source, target });

  const cases = [
    [
      "missing Start",
      base(
        "w-bad-nostart",
        "bad missing start",
        [click(), end()],
        [e("e1", "c-1", "end-1")],
      ),
    ],
    [
      "multiple Starts",
      base(
        "w-bad-twostarts",
        "bad two starts",
        [start("start-1"), start("start-2"), click(), end()],
        [
          e("e1", "start-1", "c-1"),
          e("e2", "start-2", "c-1"),
          e("e3", "c-1", "end-1"),
        ],
      ),
    ],
    [
      "missing End",
      base(
        "w-bad-noend",
        "bad missing end",
        [start(), click()],
        [e("e1", "start-1", "c-1")],
      ),
    ],
    [
      "disconnected node",
      base(
        "w-bad-orphan",
        "bad orphan",
        [start(), click(), delay("d-orphan"), end()],
        [e("e1", "start-1", "c-1"), e("e2", "c-1", "end-1")],
      ),
    ],
    [
      "branch",
      base(
        "w-bad-branch",
        "bad branch",
        [start(), click(), delay(), end()],
        [
          e("e1", "start-1", "c-1"),
          e("e2", "c-1", "d-1"),
          e("e3", "c-1", "end-1"),
        ],
      ),
    ],
    [
      "cycle (a→b→a)",
      base(
        "w-bad-cycle",
        "bad cycle",
        [start(), click("c-1"), delay("d-1"), end()],
        [
          e("e1", "start-1", "c-1"),
          e("e2", "c-1", "d-1"),
          e("e3", "d-1", "c-1"),
        ],
      ),
    ],
    [
      "invalid click coordinates",
      base(
        "w-bad-coords",
        "bad coordinates",
        [start(), click("c-1", 5000000, 400), end()],
        [e("e1", "start-1", "c-1"), e("e2", "c-1", "end-1")],
      ),
    ],
    [
      "invalid key configuration",
      base(
        "w-bad-key",
        "bad key",
        [
          start(),
          {
            id: "k-1",
            type: "keyPress",
            combo: "NotAKey",
            holdMs: 50,
            count: 1,
            intervalMs: 100,
            position: pos(280),
          },
          end(),
        ],
        [e("e1", "start-1", "k-1"), e("e2", "k-1", "end-1")],
      ),
    ],
    [
      "missing macro reference",
      base(
        "w-bad-macro",
        "bad missing macro",
        [
          start(),
          {
            id: "rm-1",
            type: "runMacro",
            macroId: "m-9999999999999-9",
            repeatCount: 1,
            speed: 1,
            position: pos(280),
          },
          end(),
        ],
        [e("e1", "start-1", "rm-1"), e("e2", "rm-1", "end-1")],
      ),
    ],
  ];

  const results = [];
  for (const [name, doc] of cases) {
    let run;
    try {
      await invoke("workflow_run", { document: doc });
      run = { accepted: true };
    } catch (err) {
      run = { accepted: false, error: err && (err.message || String(err)) };
    }
    const status = await invoke("workflow_status", {});
    results.push({ case: name, run, status: status.state });
  }

  // Malformed workflow JSON through the real import path.
  let malformed;
  try {
    await invoke("workflow_import", { json: '{"schemaVersion":1,' });
    malformed = { accepted: true };
  } catch (err) {
    malformed = { accepted: false, error: err && (err.message || String(err)) };
  }
  // Well-formed JSON, wrong shape.
  let wrongShape;
  try {
    await invoke("workflow_import", { json: '{"nodes":"nope"}' });
    wrongShape = { accepted: true };
  } catch (err) {
    wrongShape = {
      accepted: false,
      error: err && (err.message || String(err)),
    };
  }
  return JSON.stringify({ results, malformed, wrongShape });
})();
