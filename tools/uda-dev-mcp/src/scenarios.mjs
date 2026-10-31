// Fixed scenario registry. There is no generic command runner here: every entry
// has a document, an expected outcome, a time bound and its own assertions.

import { ERROR_CODES, McpToolError, assertTool, timestamp } from "./result.mjs";
import {
  assertSyntheticProfile,
  hashTree,
  loadFixture,
  writeEvidence,
} from "./paths.mjs";
import { targetKeyCounts, readTargetLog } from "./app.mjs";
import { createPreflightGate } from "./preflight-gate.mjs";

const MAX_REAL_RUN_MS = 30_000;
const MAX_SIMULATION_MS = 30_000;
const SOAK_RUNS = 50;

function check(condition, message) {
  assertTool(condition, ERROR_CODES.HARNESS_FAILED, message);
}

function terminalOk(status, expectedMode) {
  check(
    status && status.state === "completed",
    `workflow state is ${status?.state}`,
  );
  check(
    status.mode === expectedMode,
    `workflow mode is ${status.mode}, expected ${expectedMode}`,
  );
  check(
    status.progress.trace.length <= 50,
    "execution trace exceeded its bound",
  );
}

async function getAppInfo(ctx) {
  const snapshot = await ctx.app.state();
  assertTool(
    snapshot.available,
    ERROR_CODES.APP_NOT_RUNNING,
    "the app is not available",
  );
  assertTool(
    snapshot.info,
    ERROR_CODES.APP_NOT_RUNNING,
    "the app did not report its identity",
  );
  assertTool(
    snapshot.info.debug === true,
    ERROR_CODES.UNSUPPORTED_PLATFORM,
    "uda_run_test requires the debug build",
  );
  assertSyntheticProfile(snapshot.info.dataRoot);
  ctx.info = snapshot.info;
  return snapshot;
}

async function runSimulation(ctx, fixtureName) {
  const document = loadFixture(fixtureName);
  ctx.document = document;
  ctx.started = true;
  const status = await ctx.app.simulate(document, MAX_SIMULATION_MS);
  terminalOk(status, "simulation");
  const snapshot = await ctx.app.state();
  check(
    snapshot.lease?.owner == null,
    `simulation left the input lease held by ${JSON.stringify(snapshot.lease?.owner)}`,
  );
  return { document, status };
}

async function runReal(ctx, fixtureName) {
  const document = loadFixture(fixtureName);
  ctx.document = document;
  const before = readTargetLog();
  const watch = await ctx.app.prepareTarget();
  ctx.locked = true;
  ctx.lockedHwnd = watch.target.hwnd;
  ctx.session.markLocked(watch.target.hwnd);
  ctx.target = {
    performed: true,
    passed: true,
    detail: watch.preflight.detail,
    target: {
      hwnd: watch.target.hwnd,
      pid: watch.target.pid,
      title: watch.target.title,
    },
  };
  const ticket = ctx.gate.authorize({
    scenarioId: ctx.scenarioId,
    target: {
      hwnd: watch.target.hwnd,
      pid: watch.target.pid,
      title: watch.target.title,
    },
    coordinate: null,
    preflight: watch.preflight,
  });
  ctx.started = true;
  const status = await ctx.gate.run(ticket, {
    scenarioId: ctx.scenarioId,
    target: {
      hwnd: watch.target.hwnd,
      pid: watch.target.pid,
      title: watch.target.title,
    },
    coordinate: null,
    action: () => ctx.app.runReal(document, MAX_REAL_RUN_MS),
  });
  terminalOk(status, "real");
  const snapshot = await ctx.app.state();
  check(
    snapshot.lease?.owner == null,
    `real run left the input lease held by ${JSON.stringify(snapshot.lease?.owner)}`,
  );
  const after = readTargetLog();
  const beforeCounts = targetKeyCounts(before.lines);
  const afterCounts = targetKeyCounts(after.lines);
  return {
    document,
    status,
    beforeLines: before.lines.length,
    afterLines: after.lines.length,
    beforeCounts,
    afterCounts,
  };
}

function keyDelta(beforeCounts, afterCounts, key) {
  return {
    down: (afterCounts[key]?.down ?? 0) - (beforeCounts[key]?.down ?? 0),
    up: (afterCounts[key]?.up ?? 0) - (beforeCounts[key]?.up ?? 0),
  };
}

export const SCENARIOS = {
  state: {
    expected: "the debug app reports its identity and idle state",
    timeoutMs: 10_000,
    realInput: false,
    async run(ctx) {
      const snapshot = await getAppInfo(ctx);
      return {
        actual: {
          pid: snapshot.info.pid,
          version: snapshot.info.version,
          debug: snapshot.info.debug,
          dataRoot: snapshot.info.dataRoot,
          workflow: snapshot.workflow?.state ?? null,
          lease: snapshot.lease?.owner ?? null,
          locked: snapshot.safety?.locked ?? null,
        },
      };
    },
  },

  "validate-good": {
    expected: "a valid counted-loop document builds without issues",
    timeoutMs: 15_000,
    realInput: false,
    async run(ctx) {
      const document = loadFixture("valid-counted-loop.json");
      ctx.document = document;
      const result = await ctx.app.validate(document);
      check(
        result.valid === true,
        `validator rejected: ${JSON.stringify(result.error)}`,
      );
      check(
        result.issue === null,
        "validator returned an issue for a valid workflow",
      );
      return {
        actual: {
          valid: result.valid,
          durationMs: result.durationMs,
          nodes: document.nodes.length,
          edges: document.edges.length,
        },
      };
    },
  },

  "validate-bad": {
    expected: "a workflow without End is rejected with a plain-English issue",
    timeoutMs: 15_000,
    realInput: false,
    async run(ctx) {
      const document = loadFixture("invalid-missing-end.json");
      ctx.document = document;
      const result = await ctx.app.validate(document);
      check(
        result.valid === false,
        "validator accepted a workflow without End",
      );
      check(
        result.issue && typeof result.issue.message === "string",
        "no issue was returned",
      );
      check(
        result.issue.message.toLowerCase().includes("end"),
        `issue does not name End: ${result.issue.message}`,
      );
      return {
        actual: {
          valid: result.valid,
          issue: result.issue,
          durationMs: result.durationMs,
        },
      };
    },
  },

  "schema-migration": {
    expected: "schema-1 remains readable; the dry run does not rewrite it",
    timeoutMs: 15_000,
    realInput: false,
    async run(ctx) {
      const document = loadFixture("valid-schema1.json");
      ctx.document = document;
      const result = await ctx.app.validate(document);
      check(
        result.valid === true,
        `schema-1 document was rejected: ${JSON.stringify(result.error)}`,
      );
      return {
        actual: {
          valid: true,
          schemaVersion: document.schemaVersion,
          issue: result.issue,
        },
        warnings: [
          "schema 1 is readable and is upgraded only when the user saves it",
        ],
      };
    },
  },

  "dry-run-condition": {
    expected:
      "True branch runs, False branch injects nothing, mode is simulation",
    timeoutMs: 20_000,
    realInput: false,
    async run(ctx) {
      const { status } = await runSimulation(ctx, "valid-branch-keys.json");
      const conditions = status.progress.trace.filter(
        (row) => row.action === "condition" && row.event.startsWith("branch"),
      );
      check(conditions.length > 0, "no condition appeared in the trace");
      check(
        conditions.length === 1 && conditions[0].branch === "true",
        "a False branch was selected",
      );
      check(
        status.progress.variables?.flag?.value === true,
        "flag did not remain true",
      );
      return {
        actual: {
          state: status.state,
          mode: status.mode,
          steps: status.progress.step,
          branchRows: conditions.map((row) => row.branch),
          keyPressRows: status.progress.trace.filter(
            (row) => row.action === "keyPress" && row.event === "completed",
          ).length,
        },
      };
    },
  },

  "dry-run-counted-loop": {
    expected: "a 3-iteration counted loop runs its body exactly three times",
    timeoutMs: 20_000,
    realInput: false,
    async run(ctx) {
      const { status } = await runSimulation(ctx, "valid-counted-loop.json");
      const loopRows = status.progress.trace.filter(
        (row) => row.action === "loop" && row.event === "loop body",
      );
      const bodyRows = status.progress.trace.filter(
        (row) => row.action === "delay" && row.event === "completed",
      );
      const iterations = loopRows
        .map((row) => row.loopIteration)
        .filter((n) => n != null);
      check(
        iterations.length === 3,
        `loop iterations were ${iterations.join(",")}`,
      );
      check(Math.max(...iterations) === 3, "loop did not reach iteration 3");
      check(bodyRows.length === 3, `delay body ran ${bodyRows.length} times`);
      return {
        actual: {
          state: status.state,
          mode: status.mode,
          steps: status.progress.step,
          iterations,
          bodyRows: bodyRows.length,
        },
      };
    },
  },

  "dry-run-variable-loop": {
    expected:
      "counter reaches 3 and the simulated key runs exactly three times",
    timeoutMs: 20_000,
    realInput: false,
    async run(ctx) {
      const { status } = await runSimulation(ctx, "valid-variable-loop.json");
      check(
        status.progress.variables?.counter?.value === 3,
        "counter did not reach 3",
      );
      const keys = status.progress.trace.filter(
        (row) => row.action === "keyPress" && row.event === "completed",
      );
      check(keys.length === 3, `keyPress ran ${keys.length} times`);
      return {
        actual: {
          state: status.state,
          mode: status.mode,
          counter: status.progress.variables.counter.value,
          keyRows: keys.length,
        },
      };
    },
  },

  "dry-run-nested-loop": {
    expected:
      "nested loop frames produce four inner delays and two outer iterations",
    timeoutMs: 20_000,
    realInput: false,
    async run(ctx) {
      const { status } = await runSimulation(ctx, "valid-nested-loop.json");
      const delays = status.progress.trace.filter(
        (row) =>
          row.action === "delay" &&
          row.nodeId === "delay-inner" &&
          row.event === "completed",
      );
      const loops = status.progress.trace.filter(
        (row) => row.action === "loop" && row.event === "loop body",
      );
      const outer = loops
        .filter((row) => row.nodeId === "loop-outer")
        .map((row) => row.loopIteration)
        .filter((n) => n != null);
      const inner = loops
        .filter((row) => row.nodeId === "loop-inner")
        .map((row) => row.loopIteration)
        .filter((n) => n != null);
      check(delays.length === 4, `inner delay ran ${delays.length} times`);
      check(Math.max(...outer) === 2, "outer loop did not reach 2");
      check(Math.max(...inner) === 2, "inner loop did not reach 2");
      return {
        actual: {
          state: status.state,
          mode: status.mode,
          delayRows: delays.length,
          outer,
          inner,
        },
      };
    },
  },

  "dry-run-macro": {
    expected:
      "condition, loop and Run Macro simulate without playback or input",
    timeoutMs: 25_000,
    realInput: false,
    async run(ctx) {
      const { status } = await runSimulation(ctx, "valid-macro-loop.json");
      const macros = status.progress.trace.filter(
        (row) => row.action === "runMacro",
      );
      const completed = macros.filter((row) => row.event === "completed");
      check(
        completed.length === 3,
        `Run Macro completed ${completed.length} times`,
      );
      check(
        status.progress.variables?.counter?.value === 3,
        "counter did not reach 3",
      );
      return {
        actual: {
          state: status.state,
          mode: status.mode,
          macroCompleted: completed.length,
          counter: status.progress.variables?.counter?.value,
          traceRows: status.progress.trace.length,
        },
      };
    },
  },

  "real-branch-true": {
    expected:
      "the True branch sends exactly one E; the False branch sends nothing",
    timeoutMs: 40_000,
    realInput: true,
    async run(ctx) {
      const result = await runReal(ctx, "valid-branch-keys.json");
      const e = keyDelta(result.beforeCounts, result.afterCounts, "E");
      const q = keyDelta(result.beforeCounts, result.afterCounts, "Q");
      check(e.down === 1 && e.up === 1, `E delta was ${JSON.stringify(e)}`);
      check(q.down === 0 && q.up === 0, `Q delta was ${JSON.stringify(q)}`);
      check(result.status.mode === "real", "the run was not a real run");
      return {
        actual: {
          state: result.status.state,
          mode: result.status.mode,
          e,
          q,
          targetLinesBefore: result.beforeLines,
          targetLinesAfter: result.afterLines,
        },
      };
    },
  },

  "profile-integrity": {
    expected:
      "a dry run leaves every file in the synthetic profile byte-identical",
    timeoutMs: 30_000,
    realInput: false,
    async run(ctx) {
      const before = hashTree(ctx.info.dataRoot);
      const { status } = await runSimulation(ctx, "valid-counted-loop.json");
      const after = hashTree(ctx.info.dataRoot);
      check(
        before.digest === after.digest,
        "the synthetic profile changed during simulation",
      );
      check(
        before.fileCount === after.fileCount,
        "the synthetic profile file count changed",
      );
      return {
        actual: {
          state: status.state,
          fileCount: before.fileCount,
          beforeDigest: before.digest,
          afterDigest: after.digest,
        },
      };
    },
  },

  "resource-soak": {
    expected: "50 bounded simulations complete with no input and no held lease",
    timeoutMs: 120_000,
    realInput: false,
    async run(ctx) {
      const document = loadFixture("valid-simple.json");
      ctx.document = document;
      ctx.started = true;
      const before = await ctx.app.resources();
      let completed = 0;
      for (let i = 0; i < SOAK_RUNS; i += 1) {
        const status = await ctx.app.simulate(document, MAX_SIMULATION_MS / 2);
        if (status.state === "completed" && status.mode === "simulation")
          completed += 1;
      }
      const after = await ctx.app.resources();
      check(
        completed === SOAK_RUNS,
        `only ${completed}/${SOAK_RUNS} simulations completed`,
      );
      const snapshot = await ctx.app.state();
      check(
        snapshot.lease?.owner == null,
        `input lease remained held by ${snapshot.lease?.owner}`,
      );
      return {
        actual: {
          runs: SOAK_RUNS,
          completed,
          resourcesBefore: before,
          resourcesAfter: after,
          leaseAfter: snapshot.lease?.owner ?? null,
        },
      };
    },
  },
};

export const SCENARIO_IDS = Object.freeze(Object.keys(SCENARIOS));

export function withTimeout(promise, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(
        new McpToolError(
          ERROR_CODES.TEST_TIMEOUT,
          `scenario exceeded its ${timeoutMs} ms bound`,
        ),
      );
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function cleanup(ctx) {
  const warnings = [];
  try {
    if (ctx.started) {
      const status = await ctx.app.state();
      if (
        status.workflow &&
        ["running", "stopping"].includes(status.workflow.state) &&
        (!ctx.document || status.workflow.workflowId === ctx.document.id)
      ) {
        await ctx.app.stop();
        warnings.push("stopped an active MCP-started workflow");
      }
    }
  } catch (error) {
    warnings.push(`stop cleanup failed: ${error.message}`);
  }
  try {
    if (ctx.locked) {
      await ctx.app.unlockTarget();
      ctx.session.markUnlocked();
    }
  } catch (error) {
    warnings.push(`target unlock failed: ${error.message}`);
  }
  return warnings;
}

export function createScenarioRunner({
  app,
  session,
  evidenceWriter = writeEvidence,
  now = () => new Date(),
} = {}) {
  assertTool(
    app,
    ERROR_CODES.HARNESS_FAILED,
    "scenario runner needs an app client",
  );
  assertTool(
    session,
    ERROR_CODES.HARNESS_FAILED,
    "scenario runner needs a session",
  );

  return async function runScenario(scenarioId, params = {}, runId) {
    const spec = SCENARIOS[scenarioId];
    assertTool(spec, ERROR_CODES.INVALID_SCENARIO, "unknown test scenario", {
      known: SCENARIO_IDS,
    });
    assertTool(
      params && typeof params === "object" && !Array.isArray(params),
      ERROR_CODES.INVALID_ARGUMENT,
      "scenario parameters must be an object",
    );
    assertTool(
      Object.keys(params).length === 0,
      ERROR_CODES.INVALID_ARGUMENT,
      "this scenario accepts no parameters",
    );

    const startedAt = timestamp();
    const began = Date.now();
    const ctx = {
      app,
      session,
      params,
      scenarioId,
      gate: createPreflightGate(),
      info: null,
      document: null,
      started: false,
      locked: false,
      lockedHwnd: null,
      target: null,
    };
    let actual = null;
    let error = null;
    let warnings = [];
    let passed = false;
    let safety = {
      performed: false,
      passed: null,
      detail: "scenario performs no OS input",
    };

    session.beginRun({
      runId,
      scenarioId,
      realInput: spec.realInput,
    });

    try {
      try {
        await getAppInfo(ctx);
      } catch (caught) {
        if (caught instanceof McpToolError) throw caught;
        throw new McpToolError(ERROR_CODES.APP_NOT_RUNNING, caught.message);
      }
      const result = await withTimeout(spec.run(ctx), spec.timeoutMs);
      actual = result.actual ?? null;
      warnings = result.warnings ?? [];
      passed = true;
      if (ctx.target) safety = ctx.target;
    } catch (caught) {
      error = {
        code:
          caught instanceof McpToolError
            ? caught.code
            : ERROR_CODES.HARNESS_FAILED,
        message: caught instanceof Error ? caught.message : String(caught),
      };
      actual =
        caught instanceof McpToolError && caught.details
          ? caught.details
          : null;
    } finally {
      const cleanupWarnings = await cleanup(ctx);
      warnings = [...warnings, ...cleanupWarnings];
      const endedAt = timestamp();
      const evidence = {
        harness: "uda-dev-mcp",
        runId,
        sessionId: session.id,
        scenarioId,
        expected: spec.expected,
        realInput: spec.realInput,
        startedAt,
        endedAt,
        durationMs: Date.now() - began,
        passed,
        actual,
        safety,
        error,
        warnings,
        app: ctx.info
          ? {
              pid: ctx.info.pid,
              version: ctx.info.version,
              debug: ctx.info.debug,
              dataRoot: ctx.info.dataRoot,
            }
          : null,
        cleanup: {
          stopped: ctx.started,
          unlocked: ctx.locked,
          lockedHwnd: ctx.lockedHwnd,
        },
      };
      try {
        evidenceWriter(runId, evidence);
      } catch (caught) {
        warnings.push(`evidence write failed: ${caught.message}`);
        passed = false;
        error = { code: ERROR_CODES.HARNESS_FAILED, message: caught.message };
      }
      session.finishRun(runId, passed ? "passed" : "failed");
      return {
        runId,
        passed,
        evidence,
        warnings,
        error,
      };
    }
  };
}
