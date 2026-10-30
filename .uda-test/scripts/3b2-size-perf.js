(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const out = [];
  for (const [count, name, nodes, edges] of [
    [50, "3B2 size 50", 52, 51],
    [100, "3B2 size 100", 102, 101],
  ]) {
    const open = $("wf-open-" + name);
    if (!open) throw new Error("missing " + name);
    const t0 = performance.now();
    open.click();
    let renderedAt = null;
    let checkedAt = null;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      await sleep(10);
      const rendered = document.querySelectorAll(".react-flow__node").length;
      if (renderedAt === null && rendered === nodes)
        renderedAt = performance.now();
      if (
        renderedAt !== null &&
        $("wf-issues-state")?.textContent.trim() === "Checked"
      ) {
        checkedAt = performance.now();
        break;
      }
    }
    const doc = await invoke("workflow_load", { id: "w-3b2-size-" + count });
    const c0 = performance.now();
    const check = await invoke("workflow_check", { document: doc });
    const checkMs = performance.now() - c0;
    out.push({
      count,
      nodes,
      edges,
      openToRenderedMs:
        renderedAt === null ? null : Math.round(renderedAt - t0),
      openToIssuesCheckedMs:
        checkedAt === null ? null : Math.round(checkedAt - t0),
      directCheckMs: Math.round(checkMs * 10) / 10,
      check,
      domNodes: document.querySelectorAll(".react-flow__node").length,
      domEdges: document.querySelectorAll(".react-flow__edge").length,
      scrollWidth: document.body.scrollWidth,
      innerWidth,
    });
  }
  return JSON.stringify(out);
})();
