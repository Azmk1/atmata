(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const idText = () =>
    ($("wf-workflow-id")?.textContent || "").trim().replace(/^id /, "");
  const cases = [
    ["Simple click loop", 5, 5, 0],
    ["Keyboard sequence", 5, 4, 0],
    ["Conditional action", 5, 5, 1],
    ["Counter-based repetition", 6, 6, 1],
  ];
  const results = [];
  for (const [name, nodes, edges, variables] of cases) {
    const open = $("wf-open-" + name);
    if (!open)
      throw new Error(
        "no library entry for " + name + " (id=" + idText() + ")",
      );
    open.click();
    const deadline = Date.now() + 5000;
    let changed = false;
    while (Date.now() < deadline) {
      await sleep(100);
      if (($("wf-notice")?.textContent || "").includes('Opened "' + name)) {
        changed = true;
        break;
      }
    }
    await sleep(300);
    const id = idText();
    const doc = id ? await invoke("workflow_load", { id }) : null;
    results.push({
      name,
      changed,
      id,
      loadedName: doc?.name,
      schemaVersion: doc?.schemaVersion,
      nodes: doc?.nodes?.length,
      edges: doc?.edges?.length,
      variables: doc?.variables?.length,
      expected: { nodes, edges, variables },
      valid:
        doc?.nodes?.length === nodes &&
        doc?.edges?.length === edges &&
        (doc?.variables?.length ?? 0) === variables,
      domNodes: document.querySelectorAll(".react-flow__node").length,
      domEdges: document.querySelectorAll(".react-flow__edge").length,
      clean: !!$("wf-clean"),
    });
  }
  return JSON.stringify(results);
})();
