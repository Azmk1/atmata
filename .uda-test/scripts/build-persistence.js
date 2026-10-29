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
  const setInput = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };

  await waitFor("New button", () => $("wf-new") && !$("wf-new").disabled);
  click("wf-new");
  await waitFor("new workflow", () => $("wf-name") && $("wf-add-mouseClick"));

  setInput($("wf-name"), "Accept persistence");
  await sleep(150);

  for (const type of ["mouseClick", "delay", "keyPress"]) {
    click("wf-add-" + type);
    await sleep(150);
  }
  return JSON.stringify({
    name: $("wf-name").value,
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
  });
})();
