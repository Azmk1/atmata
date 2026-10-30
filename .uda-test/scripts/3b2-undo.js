(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const node = () =>
    document.querySelector(".react-flow__node[data-id=n-mvug6ku3-0]");
  const snap = () => ({
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
    node: !!node(),
    transform: node()?.style.transform ?? null,
    duration: $("wf-field-duration")?.value ?? null,
    selectedTitle: $("wf-inspector-title")?.textContent.trim() ?? null,
    dirty: !!$("wf-dirty"),
    undoDisabled: $("wf-undo")?.disabled,
    redoDisabled: $("wf-redo")?.disabled,
  });
  const steps = [snap()];
  for (let i = 0; i < 8; i++) {
    if (!$("wf-undo")?.disabled) $("wf-undo").click();
    await sleep(220);
    steps.push(snap());
  }
  // Redo everything that can be redone.
  let redoCount = 0;
  for (let i = 0; i < 12; i++) {
    if ($("wf-redo")?.disabled) break;
    $("wf-redo").click();
    redoCount++;
    await sleep(220);
  }
  return JSON.stringify({ steps, redoCount, final: snap() });
})();
