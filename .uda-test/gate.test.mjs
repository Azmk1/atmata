import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildGatedInputArgs } from "./lib/gate.mjs";

const harnessRoot = path.dirname(fileURLToPath(import.meta.url));

test("the Node adapter builds one allowlisted ticket request", () => {
  const args = buildGatedInputArgs({
    scenarioId: "positive-window-click",
    action: "click",
    clientX: 100,
    clientY: 100,
  });
  assert.deepEqual(args.slice(-12), [
    "-Scenario",
    "positive-window-click",
    "-Action",
    "click",
    "-ReadyFile",
    "keytarget.ready.json",
    "-ClientX",
    "100",
    "-ClientY",
    "100",
    "-Button",
    "left",
  ]);
});

test("the Node adapter refuses arbitrary actions and malformed scenarios", () => {
  assert.throws(
    () => buildGatedInputArgs({ scenarioId: "ok", action: "shell" }),
    /not allowlisted/,
  );
  assert.throws(
    () =>
      buildGatedInputArgs({
        scenarioId: "../escape",
        action: "click",
        clientX: 1,
        clientY: 1,
      }),
    /scenario id/,
  );
  assert.throws(
    () =>
      buildGatedInputArgs({
        scenarioId: "ok",
        action: "click",
        clientX: 1.5,
        clientY: 2,
      }),
    /integer client coordinates/,
  );
  assert.throws(
    () =>
      buildGatedInputArgs({
        scenarioId: "ok",
        action: "combo",
        readyFile: "../outside.json",
      }),
    /ready file/,
  );
});

test("historical JavaScript real-input drivers are retired at their source", () => {
  const drivers = [
    "3b1-cancel-long.js",
    "3b1-graph-cases.js",
    "3b1-invalid-graphs.js",
    "3b1-macro-loop.js",
    "3b1-max-steps.js",
    "3b1-run-by-name.js",
    "3b1-run-monitor.js",
    "3b1-soak.js",
    "3b1-start-by-name.js",
    "3b2-lease-conflict.js",
    "3b2-real-run.js",
    "3b2-soak.js",
    "3b2-start-and-status.js",
    "cancel-macro.js",
    "invalid-graphs.js",
    "lease-conflicts.js",
    "lease-ipc.js",
    "open-run-persistence.js",
    "phase4a1-cancel.js",
    "phase4a1-macro-gap.js",
    "phase4a1-macro.js",
    "phase4a1-nested.js",
    "run-and-backend-check.js",
    "run-highlight.js",
    "run-monitored.js",
    "soak.js",
    "start-hold.js",
    "ui-invalid.js",
  ];
  for (const name of drivers) {
    const source = fs.readFileSync(
      path.join(harnessRoot, "scripts", name),
      "utf8",
    );
    assert.match(source, /REAL-INPUT DRIVER RETIRED/, name);
    assert.match(source, /throw new Error\(/, name);
  }
});
