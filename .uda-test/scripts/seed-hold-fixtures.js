(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const out = {};

  // A macro that holds Q for 2.5 s, so cancellation can be measured while a key
  // is physically down inside macro playback.
  const macro = await invoke("macro_new", { name: "Accept cancel hold" });
  macro.events = [
    { delayMs: 0, type: "keyDown", key: "Q" },
    { delayMs: 2500, type: "keyUp", key: "Q" },
  ];
  await invoke("macro_save", { document: macro });
  out.macro = { id: macro.id, name: macro.name };

  const doc = (id, name, nodes, edges) => ({
    schemaVersion: 1,
    id,
    name,
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes,
    edges,
  });
  const e = (n, source, target) => ({ id: "e" + n, source, target });

  // Start -> Key Press (E held 3000 ms) -> End.
  await invoke("workflow_save", {
    document: doc(
      "w-accept-hold",
      "Accept hold stop",
      [
        { id: "start-1", type: "start", position: { x: 80, y: 160 } },
        {
          id: "k-1",
          type: "keyPress",
          combo: "E",
          holdMs: 3000,
          count: 1,
          intervalMs: 100,
          position: { x: 280, y: 160 },
        },
        { id: "end-1", type: "end", position: { x: 480, y: 160 } },
      ],
      [e(1, "start-1", "k-1"), e(2, "k-1", "end-1")],
    ),
  });

  // Start -> Run Macro (Q held 2.5 s) -> End.
  await invoke("workflow_save", {
    document: doc(
      "w-accept-cancel-macro",
      "Accept cancel macro",
      [
        { id: "start-1", type: "start", position: { x: 80, y: 160 } },
        {
          id: "rm-1",
          type: "runMacro",
          macroId: macro.id,
          repeatCount: 1,
          speed: 1,
          position: { x: 280, y: 160 },
        },
        { id: "end-1", type: "end", position: { x: 480, y: 160 } },
      ],
      [e(1, "start-1", "rm-1"), e(2, "rm-1", "end-1")],
    ),
  });

  const list = await invoke("workflow_list", {});
  out.workflows = list
    .filter((w) => w.name.startsWith("Accept "))
    .map((w) => w.name);
  return JSON.stringify(out);
})();
