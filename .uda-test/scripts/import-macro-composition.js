(async () => {
  const WF = {
    schemaVersion: 1,
    id: "w-accept-macro",
    name: "Accept macro composition",
    createdAt: "2026-10-28T12:00:00Z",
    modifiedAt: "2026-10-28T12:00:00Z",
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "rm-1",
        type: "runMacro",
        macroId: "m-1793162000000-0",
        repeatCount: 1,
        speed: 1,
        position: { x: 280, y: 160 },
      },
      {
        id: "d-1",
        type: "delay",
        durationMs: 5000,
        position: { x: 480, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 680, y: 160 } },
    ],
    edges: [
      { id: "e1", source: "start-1", target: "rm-1" },
      { id: "e2", source: "rm-1", target: "d-1" },
      { id: "e3", source: "d-1", target: "end-1" },
    ],
  };
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, what, timeout = 6000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const value = fn();
      if (value) return value;
      if (Date.now() > deadline)
        throw new Error("timed out waiting for " + what);
      await sleep(100);
    }
  };
  // Make sure the Workflows page is mounted.
  if (
    !document.querySelector("h2") ||
    document.querySelector("h2").textContent.trim() !== "Build, connect and run"
  ) {
    const nav = [...document.querySelectorAll("button")].find(
      (b) => (b.textContent || "").trim() === "Workflows",
    );
    if (!nav) throw new Error("no Workflows nav button");
    nav.click();
    await waitFor(
      () =>
        document.querySelector("h2") &&
        document.querySelector("h2").textContent.trim() ===
          "Build, connect and run",
      "Workflows page",
    );
  }
  const area = await waitFor(() => $("wf-import-json"), "import textarea");
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  ).set;
  setter.call(area, JSON.stringify(WF));
  area.dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(100);
  const before = $("wf-workflow-id")
    ? $("wf-workflow-id").textContent.trim()
    : "";
  $("wf-import-paste").click();
  await waitFor(
    () =>
      ($("wf-notice") && /Imported/.test($("wf-notice").textContent)) ||
      ($("wf-error") && $("wf-error").textContent.trim().length > 0),
    "import result",
  );
  await sleep(300);
  return JSON.stringify({
    imported: !!($("wf-notice") && /Imported/.test($("wf-notice").textContent)),
    notice: $("wf-notice") ? $("wf-notice").textContent.trim() : null,
    error: $("wf-error") ? $("wf-error").textContent.trim() : null,
    name: $("wf-name") ? $("wf-name").value : null,
    id: $("wf-workflow-id") ? $("wf-workflow-id").textContent.trim() : null,
    before,
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
  });
})();
