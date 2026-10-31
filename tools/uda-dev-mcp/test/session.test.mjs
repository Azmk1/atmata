import assert from "node:assert/strict";
import test from "node:test";
import { createSession } from "../src/session.mjs";
import { ERROR_CODES } from "../src/result.mjs";

test("a session prevents overlapping MCP runs", () => {
  const session = createSession();
  session.beginRun({ runId: "run-one", scenarioId: "state", realInput: false });
  assert.throws(
    () =>
      session.beginRun({
        runId: "run-two",
        scenarioId: "state",
        realInput: false,
      }),
    (error) => error.code === ERROR_CODES.DUPLICATE_RUN,
  );
  session.finishRun("run-one");
  assert.doesNotThrow(() =>
    session.beginRun({
      runId: "run-two",
      scenarioId: "state",
      realInput: false,
    }),
  );
});

test("real-input state is tracked and cleared", () => {
  const session = createSession();
  session.beginRun({
    runId: "run-real",
    scenarioId: "real-branch-true",
    realInput: true,
  });
  assert.equal(session.realInputActive, true);
  session.markLocked(123);
  assert.equal(session.lockedHwnd, 123);
  session.finishRun("run-real");
  session.markUnlocked();
  assert.equal(session.realInputActive, false);
  assert.equal(session.lockedHwnd, null);
});

test("finished runs remain queryable for cleanup", () => {
  const session = createSession();
  session.beginRun({
    runId: "run-keep",
    scenarioId: "state",
    realInput: false,
  });
  session.finishRun("run-keep", "passed");
  assert.equal(session.getRun("run-keep").status, "passed");
  assert.equal(session.getRun("run-missing"), null);
});
