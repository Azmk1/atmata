// Windows v1 release-acceptance runner.
//
// Usage:
//   node .uda-test/acceptance.mjs                 # all non-input scenarios
//   node .uda-test/acceptance.mjs --scenario simulate
//   node .uda-test/acceptance.mjs --out .uda-test/evidence/3c-acceptance.json
//
// The app must already be running with the test-only devtools port, exactly as
// cdp.mjs requires. No scenario sends synthetic input, so this runner does not
// replace the target-side preflight cases in .uda-test/README.md.

import { join } from "node:path";
import {
  assert,
  cdp,
  cdpEval,
  harnessRoot,
  runScenario,
  sampleResources,
  targetLogLines,
  writeReport,
} from "./lib/scenario.mjs";

const SCENARIOS = {
  "app-identity": {
    expected: "the release app page is mounted and reports its fixed title",
    async run() {
      const actual = cdpEval(`JSON.stringify({
        title: document.title,
        heading: document.querySelector("h2")?.textContent ?? null,
        testIds: document.querySelectorAll("[data-testid]").length,
        tauri: !!window.__TAURI_INTERNALS__
      })`);
      assert(
        actual.title === "Universal Desktop Automation",
        `unexpected title: ${actual.title}`,
      );
      assert(actual.tauri === true, "Tauri IPC bridge is not available");
      assert(actual.testIds > 0, "the app did not mount any testable controls");
      return { actual };
    },
  },

  "settings-state": {
    expected: "schema-4 settings load with a non-empty emergency stop",
    async run() {
      const actual = cdpEval(`(async () => {
        const s = await window.__TAURI_INTERNALS__.invoke("settings_get");
        return JSON.stringify({
          schemaVersion: s.schemaVersion,
          emergencyStop: s.emergencyStopShortcut,
          hasWorkflowSelection: !!s.hotkeyWorkflowId,
          reducedMotion: s.reducedMotion
        });
      })()`);
      assert(
        actual.schemaVersion === 4,
        `settings schema is ${actual.schemaVersion}, expected 4`,
      );
      assert(!!actual.emergencyStop, "the emergency stop shortcut is empty");
      return { actual };
    },
  },

  "workflow-clean": {
    expected: "no workflow or recorder is active before the scenarios run",
    async run() {
      const actual = cdpEval(`(async () => {
        const invoke = (c, a = {}) => window.__TAURI_INTERNALS__.invoke(c, a);
        const w = await invoke("workflow_status");
        const r = await invoke("recorder_status");
        return JSON.stringify({ workflow: w.state, recorder: r.state });
      })()`);
      assert(
        !["running", "stopping"].includes(actual.workflow),
        `workflow is already ${actual.workflow}`,
      );
      assert(
        !["preparing", "recording", "stopping"].includes(actual.recorder),
        `recorder is already ${actual.recorder}`,
      );
      return { actual };
    },
  },

  simulate: {
    expected: "dry run completes with counter = 3 and sends zero target input",
    async run() {
      const before = targetLogLines();
      cdp(["nav", "Workflows"]);
      const actual = cdp(
        ["evalfile", join(harnessRoot, "scripts", "3b2-simulate-fixture.js")],
        60000,
      );
      const after = targetLogLines();
      assert(
        actual.state === "completed",
        `simulation state is ${actual.state}`,
      );
      assert(actual.mode === "simulation", `mode is ${actual.mode}`);
      assert(
        actual.variables?.counter?.value === 3,
        `counter is ${actual.variables?.counter?.value}`,
      );
      assert(
        actual.traceLen > 0 && actual.traceLen <= 50,
        `trace length ${actual.traceLen}`,
      );
      assert(
        actual.errors.length === 0,
        `simulation reported: ${actual.errors.join(", ")}`,
      );
      assert(
        after === before,
        `simulation added ${after - before} target input lines`,
      );
      return {
        actual: {
          ...actual,
          targetLinesBefore: before,
          targetLinesAfter: after,
        },
      };
    },
  },

  "lease-probe": {
    expected:
      "the input lease is free after the scenarios (a recorder start is accepted)",
    async run() {
      const actual = cdpEval(`(async () => {
        const invoke = (c, a = {}) => window.__TAURI_INTERNALS__.invoke(c, a);
        let lease = "accepted";
        try {
          await invoke("recorder_start", { recordKeys: false });
          await invoke("recorder_stop");
        } catch (e) {
          lease = "rejected: " + (e.message || e);
        }
        const w = await invoke("workflow_status");
        const r = await invoke("recorder_status");
        return JSON.stringify({ lease, workflow: w.state, recorder: r.state });
      })()`);
      assert(actual.lease === "accepted", actual.lease);
      assert(
        !["running", "stopping"].includes(actual.workflow),
        `workflow is ${actual.workflow} after the lease probe`,
      );
      return { actual };
    },
  },

  "resource-snapshot": {
    expected: "the main process reports numeric resource counters",
    async run() {
      const resources = sampleResources();
      for (const key of [
        "pid",
        "threads",
        "handles",
        "privateMB",
        "workingSetMB",
      ]) {
        assert(
          Number.isFinite(resources[key]),
          `resource ${key} is not a number`,
        );
      }
      return { actual: resources, resources };
    },
  },
};

function parseArgs(argv) {
  const options = {
    out: join(harnessRoot, "evidence", "3c-acceptance.json"),
    scenario: null,
  };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") options.out = argv[++i];
    else if (argv[i] === "--scenario") options.scenario = argv[++i];
  }
  return options;
}

const options = parseArgs(process.argv.slice(2));
const ids = options.scenario ? [options.scenario] : Object.keys(SCENARIOS);
for (const id of ids) {
  if (!SCENARIOS[id]) {
    console.error(
      `unknown scenario "${id}" (known: ${Object.keys(SCENARIOS).join(", ")})`,
    );
    process.exit(2);
  }
}

const results = [];
for (const id of ids) {
  const spec = SCENARIOS[id];
  process.stderr.write(`running ${id}... `);
  const result = await runScenario({
    id,
    expected: spec.expected,
    run: spec.run,
  });
  process.stderr.write(result.passed ? "pass\n" : "FAIL\n");
  results.push(result);
}

const report = writeReport(options.out, results, {
  environment: {
    platform: process.platform,
    node: process.version,
    note: "No scenario in this runner sends synthetic input; target-side cases are separate preflight-gated drivers.",
  },
});
console.log(JSON.stringify(report, null, 2));
const failed = results.filter((result) => !result.passed);
if (failed.length > 0) {
  console.error(`${failed.length} of ${results.length} scenario(s) failed`);
  process.exit(1);
}
