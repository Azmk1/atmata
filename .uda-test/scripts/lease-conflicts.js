// Phase 4A.3: historical driver retired. It dispatched real input directly through
// the WebView and could not be bound to the canonical PowerShell ticket. Simulation
// and validation drivers remain available. Use the Rust application acceptance path for real input.
throw new Error(
  "REAL-INPUT DRIVER RETIRED (Phase 4A.3): use the Rust application acceptance path",
);
(async () => {
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const read = (id) => ($(id) ? $(id).textContent.trim() : null);
  const heading = () =>
    (document.querySelector("h2")?.textContent || "").trim();
  const nav = async (label) => {
    const target = [...document.querySelectorAll("button")].find(
      (b) => (b.textContent || "").trim() === label,
    );
    if (!target) throw new Error("no nav button " + label);
    if (target.getAttribute("aria-current") !== "page") {
      const before = heading();
      target.click();
      const deadline = Date.now() + 5000;
      while (heading() === before) {
        if (Date.now() > deadline) throw new Error("nav stuck on " + label);
        await sleep(120);
      }
    }
    await sleep(250);
  };
  const click = (id) => {
    const el = $(id);
    if (!el) throw new Error("missing " + id);
    if (el.disabled) throw new Error(id + " is disabled");
    el.click();
  };
  const alertText = () => {
    const el = document.querySelector('[role="alert"]');
    return el ? el.textContent.trim() : null;
  };
  // Mounts fetch the library and load documents asynchronously, so every control is
  // waited for instead of sleeping a guessed amount.
  const waitFor = async (what, fn, timeout = 8000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (fn()) return;
      if (Date.now() > deadline)
        throw new Error("timed out waiting for " + what);
      await sleep(120);
    }
  };
  const openSaved = async (name) => {
    await waitFor(
      "open button " + name,
      () => $(`wf-open-${name}`) && !$(`wf-open-${name}`).disabled,
    );
    click(`wf-open-${name}`);
    await waitFor(
      "workflow " + name + " loaded",
      () =>
        $("wf-name")?.value === name && $("wf-run") && !$("wf-run").disabled,
    );
  };
  const clicker = () => invoke("clicker_status", {});
  const wf = () => invoke("workflow_status", {});
  const out = {};

  // --- Phase A: Auto Clicker holds the lease, workflow start is rejected.
  await nav("Auto Clicker");
  click("clicker-start");
  await sleep(700);
  out.clickerStarted = read("clicker-state");

  await nav("Workflows");
  await openSaved("Accept lease hold");
  click("wf-run");
  await sleep(800);
  out.autoClickerVsWorkflow = {
    error: read("wf-error"),
    status: $("wf-status")?.getAttribute("data-state"),
  };
  out.clickerStillHealthy = (await clicker()).state;
  out.workflowStatusWhileClicker = (await wf()).state;

  // --- Release: stop the clicker, then a workflow must start immediately.
  await nav("Auto Clicker");
  click("clicker-stop");
  await sleep(900);
  out.clickerStopped = read("clicker-state");

  await nav("Workflows");
  await openSaved("Accept lease hold");
  click("wf-run");
  await sleep(700);
  out.workflowAfterClickerRelease = (await wf()).state;
  out.stopClicked = true;
  click("wf-stop");
  await sleep(1200);
  out.workflowStoppedByUser = (await wf()).state;

  // --- Phase B: a running workflow blocks Key Presser and Macro Playback.
  await waitFor("Run enabled", () => !$("wf-run").disabled);
  click("wf-run");
  await sleep(400);
  out.workflowRunning = (await wf()).state;

  await nav("Key Presser");
  click("keypresser-start");
  await sleep(600);
  out.workflowVsKeyPresser = {
    alert: alertText(),
    state: read("keypresser-state"),
  };

  await nav("Macro Recorder");
  await waitFor(
    "saved macro entry",
    () =>
      $("macro-saved-WF mixed input") &&
      !$("macro-saved-WF mixed input").disabled,
  );
  click("macro-saved-WF mixed input");
  await waitFor(
    "macro loaded",
    () => $("macro-play") && !$("macro-play").disabled,
  );
  click("macro-play");
  await sleep(700);
  out.workflowVsMacroPlayback = {
    error: read("macro-error"),
    playback: read("macro-playback-state"),
  };

  // The running workflow must still be healthy and owned by itself.
  out.workflowStillRunning = (await wf()).state;
  await nav("Workflows");
  out.workflowUiState = $("wf-status")?.getAttribute("data-state");
  click("wf-stop");
  await sleep(1300);
  out.workflowStoppedAfterConflicts = (await wf()).state;

  // --- Release: the Key Presser must start immediately once the lease is free.
  await nav("Key Presser");
  click("keypresser-start");
  await sleep(500);
  out.keyPresserAfterRelease = read("keypresser-state");
  click("keypresser-stop");
  await sleep(900);
  out.keyPresserStopped = read("keypresser-state");

  // --- Phase C: Macro Recorder holds the lease, workflow start is rejected.
  await nav("Macro Recorder");
  await waitFor(
    "record button",
    () => $("macro-record") && !$("macro-record").disabled,
  );
  click("macro-record");
  await sleep(700);
  out.recorderState = read("macro-recorder-state");
  out.recorderError = read("macro-error");

  await nav("Workflows");
  await openSaved("Accept lease hold");
  click("wf-run");
  await sleep(800);
  out.recorderVsWorkflow = {
    error: read("wf-error"),
    status: (await wf()).state,
  };

  // Release: stop the recorder, discard anything captured, then run again.
  await nav("Macro Recorder");
  click("macro-stop-record");
  await sleep(900);
  out.recorderStopped = {
    state: read("macro-recorder-state"),
    message: read("macro-recorder-message"),
  };
  if ($("macro-discard-recording")) {
    click("macro-discard-recording");
    await sleep(500);
  }

  await nav("Workflows");
  await openSaved("Accept lease hold");
  click("wf-run");
  await sleep(700);
  out.workflowAfterRecorderRelease = (await wf()).state;
  click("wf-stop");
  await sleep(1300);
  out.finalWorkflow = (await wf()).state;
  return JSON.stringify(out);
})();
