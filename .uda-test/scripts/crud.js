(async () => {
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (what, fn, timeout = 8000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (fn()) return;
      if (Date.now() > deadline)
        throw new Error("timed out waiting for " + what);
      await sleep(120);
    }
  };
  const click = (id) => {
    const el = $(id);
    if (!el) throw new Error("missing " + id);
    if (el.disabled) throw new Error(id + " disabled");
    el.click();
  };
  const names = () =>
    [...document.querySelectorAll('[data-testid^="wf-saved-"]')].map((el) =>
      el.getAttribute("data-testid").slice("wf-saved-".length),
    );
  const setInput = (el, value) => {
    Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const out = { before: names() };

  // Duplicate the kept workflow.
  click("wf-duplicate-Accept persistence");
  await waitFor("copy", () => names().includes("Accept persistence copy"));
  out.afterDuplicate = names();

  // Rename the copy.
  click("wf-rename-Accept persistence copy");
  await waitFor("rename input", () =>
    $("wf-rename-input-Accept persistence copy"),
  );
  setInput($("wf-rename-input-Accept persistence copy"), "Accept crud temp");
  const row = $("wf-saved-Accept persistence copy");
  const save = [...row.querySelectorAll("button")].find(
    (b) => (b.textContent || "").trim() === "Save",
  );
  if (!save) throw new Error("rename Save button missing");
  save.click();
  await waitFor("renamed", () => names().includes("Accept crud temp"));
  out.afterRename = names();

  // Open it, confirming the renamed document loads.
  click("wf-open-Accept crud temp");
  await waitFor(
    "opened crud",
    () => $("wf-name")?.value === "Accept crud temp",
  );
  out.openedRenamed = {
    name: $("wf-name").value,
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
  };

  // Delete the disposable copy (the driver accepts the confirm dialog).
  click("wf-delete-Accept crud temp");
  await waitFor("deleted", () => !names().includes("Accept crud temp"));
  out.afterDelete = names();

  const list = await window.__TAURI_INTERNALS__.invoke("workflow_list", {});
  out.originalStillSaved = list.some((w) => w.name === "Accept persistence");
  out.original = await window.__TAURI_INTERNALS__.invoke("workflow_load", {
    id: list.find((w) => w.name === "Accept persistence").id,
  });
  return JSON.stringify({
    before: out.before,
    afterDuplicate: out.afterDuplicate,
    afterRename: out.afterRename,
    afterDelete: out.afterDelete,
    openedRenamed: out.openedRenamed,
    originalStillSaved: out.originalStillSaved,
    originalNodes: out.original.nodes.length,
    originalEdges: out.original.edges.length,
  });
})();
