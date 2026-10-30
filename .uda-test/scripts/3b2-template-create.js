(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const idText = () =>
    ($("wf-workflow-id")?.textContent || "").trim().replace(/^id /, "");
  const templates = ["click-loop", "conditional-action", "counter-repetition"];
  const results = [];
  for (const t of templates) {
    const before = idText();
    $("wf-templates").click();
    await sleep(150);
    const use = $("wf-use-template-" + t);
    if (!use) throw new Error("missing template button " + t);
    use.click();
    const deadline = Date.now() + 8000;
    let id = "";
    while (Date.now() < deadline) {
      await sleep(120);
      id = idText();
      if (
        id &&
        id !== before &&
        $("wf-notice")?.textContent.includes("from a template")
      )
        break;
    }
    await sleep(400);
    const doc = id ? await invoke("workflow_load", { id }) : null;
    let check = null;
    if (doc) check = await invoke("workflow_check", { document: doc });
    if ($("wf-save") && !$("wf-save").disabled) $("wf-save").click();
    await sleep(500);
    results.push({
      template: t,
      id,
      name: doc?.name ?? null,
      schemaVersion: doc?.schemaVersion ?? null,
      nodes: doc?.nodes?.length ?? null,
      edges: doc?.edges?.length ?? null,
      variables: doc?.variables?.map((v) => v.name + ":" + v.kind) ?? [],
      ports: doc?.edges?.map((e) => e.sourcePort + ">" + e.targetPort) ?? [],
      check,
      issue: $("wf-issue")?.textContent?.trim() ?? null,
      issuesState: $("wf-issues-state")?.textContent?.trim() ?? null,
      notice: $("wf-notice")?.textContent?.trim() ?? null,
      savedClean: !!$("wf-clean"),
      domNodes: document.querySelectorAll(".react-flow__node").length,
      domEdges: document.querySelectorAll(".react-flow__edge").length,
      status: $("wf-status")?.getAttribute("data-state"),
    });
  }
  return JSON.stringify(results);
})();
