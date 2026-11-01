import assert from "node:assert/strict";
import test from "node:test";
import { createScenarioRunner, withTimeout } from "../src/scenarios.mjs";
import { createSession } from "../src/session.mjs";
import { ERROR_CODES } from "../src/result.mjs";
import { REAL_PROFILE } from "../src/paths.mjs";
import { makeApp, makeProfile, removeProfile } from "./helpers.mjs";

function runnerFor(t, appOverrides = {}, evidenceWriter = () => {}) {
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const app = makeApp(profile, appOverrides);
  const session = createSession();
  return {
    app,
    session,
    run: createScenarioRunner({ app, session, evidenceWriter }),
  };
}

test("unknown scenario and unsupported parameters are refused", async (t) => {
  const { run } = runnerFor(t);
  await assert.rejects(
    () => run("not-a-scenario", {}, "run-invalid-1"),
    (error) => error.code === ERROR_CODES.INVALID_SCENARIO,
  );
  await assert.rejects(
    () => run("state", { arbitrary: true }, "run-invalid-2"),
    (error) => error.code === ERROR_CODES.INVALID_ARGUMENT,
  );
});

test("validation scenarios assert the actual backend result", async (t) => {
  const { run } = runnerFor(t);
  const good = await run("validate-good", {}, "run-good-1");
  assert.equal(good.passed, true);
  const bad = await run("validate-bad", {}, "run-bad-1");
  assert.equal(bad.passed, true);
  assert.equal(bad.evidence.actual.valid, false);
});

test("a scenario whose assertion fails is reported as failed, not passed", async (t) => {
  const { run } = runnerFor(t, {
    async validate() {
      return {
        valid: false,
        error: { message: "forced rejection" },
        issue: null,
        durationMs: 1,
      };
    },
  });
  const result = await run("validate-good", {}, "run-fail-1");
  assert.equal(result.passed, false);
  assert.equal(result.error.code, ERROR_CODES.HARNESS_FAILED);
});

test("simulation scenarios pass on bounded trace data", async (t) => {
  const { run } = runnerFor(t);
  for (const [scenario, id] of [
    ["dry-run-condition", "run-cond-1"],
    ["dry-run-counted-loop", "run-loop-1"],
    ["dry-run-variable-loop", "run-varloop-1"],
    ["dry-run-nested-loop", "run-nested-1"],
    ["dry-run-macro", "run-macro-1"],
    ["profile-integrity", "run-hash-1"],
    ["resource-soak", "run-soak-1"],
  ]) {
    const result = await run(scenario, {}, id);
    assert.equal(
      result.passed,
      true,
      `${scenario}: ${JSON.stringify(result.error)}`,
    );
  }
});

test("a real profile and a release build are refused before any scenario", async (t) => {
  const { run } = runnerFor(t, {
    async state() {
      return {
        available: true,
        info: {
          pid: 1,
          version: "0.1.0",
          debug: false,
          dataRoot: REAL_PROFILE,
          startedAtMs: 1,
        },
        workflow: { state: "idle" },
        lease: { owner: null },
        safety: { locked: false },
      };
    },
  });
  const release = await run("state", {}, "run-release-1");
  assert.equal(release.passed, false);
  assert.equal(release.error.code, ERROR_CODES.UNSUPPORTED_PLATFORM);
});

test("the retired real-input scenario refuses before touching a target", async (t) => {
  let prepared = 0;
  const { run } = runnerFor(t, {
    async prepareTarget() {
      prepared += 1;
      throw new Error("must not be called");
    },
  });
  const result = await run("real-branch-true", {}, "run-retired-real");
  assert.equal(result.passed, false);
  assert.equal(result.error.code, ERROR_CODES.HARNESS_FAILED);
  assert.match(result.error.message, /retired/);
  assert.equal(prepared, 0);
});

test("the scenario runner records an evidence-write failure", async (t) => {
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const session = createSession();
  const run = createScenarioRunner({
    app: makeApp(profile),
    session,
    evidenceWriter() {
      throw new Error("disk full");
    },
  });
  const result = await run("state", {}, "run-evidence-fail");
  assert.equal(result.passed, false);
  assert.equal(result.error.code, ERROR_CODES.HARNESS_FAILED);
});

test("withTimeout rejects with TEST_TIMEOUT", async () => {
  await assert.rejects(
    () => withTimeout(new Promise(() => {}), 10),
    (error) => error.code === ERROR_CODES.TEST_TIMEOUT,
  );
});
