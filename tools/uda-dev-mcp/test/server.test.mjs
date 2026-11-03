import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createSession } from "../src/session.mjs";
import { ERROR_CODES } from "../src/result.mjs";
import { REAL_PROFILE, evidencePath } from "../src/paths.mjs";
import {
  body,
  connect,
  isError,
  makeApp,
  makeProfile,
  removeProfile,
} from "./helpers.mjs";

async function setup(t, overrides = {}, session = createSession()) {
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const app = makeApp(profile, overrides);
  const connected = await connect({ app, session });
  t.after(async () => {
    await connected.client.close();
    await connected.server.close();
  });
  return { ...connected, app, profile };
}

test("Freebuff sees exactly the six documented tools", async (t) => {
  const { client } = await setup(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "uda_cleanup_test",
    "uda_get_evidence",
    "uda_get_resources",
    "uda_get_state",
    "uda_run_test",
    "uda_validate_workflow",
  ]);
  for (const tool of tools) {
    assert.ok(tool.description.length > 20);
    assert.ok(tool.inputSchema);
  }
});

test("uda_get_state returns the app's own report", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_get_state",
    arguments: {},
  });
  assert.equal(isError(result), false);
  const value = body(result);
  assert.equal(value.tool, "uda_get_state");
  assert.equal(value.data.info.pid, 4242);
  assert.equal(value.data.lease.owner, null);
});

test("uda_get_state returns a structured unavailable status, not a thrown error", async (t) => {
  const { client } = await setup(t, {
    async state() {
      throw new Error("no page target titled Universal Desktop Automation");
    },
  });
  const result = await client.callTool({
    name: "uda_get_state",
    arguments: {},
  });
  assert.equal(isError(result), false);
  const value = body(result);
  assert.equal(value.outcome, "unavailable");
  assert.equal(value.error.code, ERROR_CODES.APP_NOT_RUNNING);
});

test("uda_validate_workflow uses the backend result for a fixture", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_validate_workflow",
    arguments: { fixture: "valid-counted-loop.json" },
  });
  assert.equal(isError(result), false);
  const value = body(result);
  assert.equal(value.data.valid, true);
  assert.equal(value.data.fixture, "valid-counted-loop.json");
  assert.equal(value.data.nodeCount, 4);
  assert.equal(value.data.edgeCount, 4);
});

test("uda_validate_workflow reports a precise invalid issue", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_validate_workflow",
    arguments: { fixture: "invalid-missing-end.json" },
  });
  const value = body(result);
  assert.equal(value.data.valid, false);
  assert.match(value.data.issues[0].message, /End node/);
});

test("uda_validate_workflow rejects both and neither inputs", async (t) => {
  const { client } = await setup(t);
  for (const args of [{}, { fixture: "valid-simple.json", document: {} }]) {
    const result = await client.callTool({
      name: "uda_validate_workflow",
      arguments: args,
    });
    assert.equal(isError(result), true);
    assert.equal(body(result).error.code, ERROR_CODES.INVALID_ARGUMENT);
  }
});

test("uda_validate_workflow maps an unreachable app to APP_NOT_RUNNING", async (t) => {
  const { client } = await setup(t, {
    async validate() {
      throw new Error("devtools websocket failed");
    },
  });
  const result = await client.callTool({
    name: "uda_validate_workflow",
    arguments: { fixture: "valid-simple.json" },
  });
  assert.equal(isError(result), true);
  assert.equal(body(result).error.code, ERROR_CODES.APP_NOT_RUNNING);
});

test("uda_run_test rejects an unknown scenario", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "shell" },
  });
  assert.equal(isError(result), true);
  assert.equal(body(result).error.code, ERROR_CODES.INVALID_SCENARIO);
});

test("a test run produces evidence retrievable by run ID", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "validate-bad" },
  });
  assert.equal(isError(result), false);
  const value = body(result);
  assert.equal(value.data.passed, true);
  assert.match(value.runId, /^run-/);

  const evidence = await client.callTool({
    name: "uda_get_evidence",
    arguments: { runId: value.runId },
  });
  assert.equal(body(evidence).data.scenarioId, "validate-bad");
  fs.rmSync(evidencePath(value.runId), { force: true });
});

test("evidence lookup rejects traversal and missing IDs", async (t) => {
  const { client } = await setup(t);
  for (const runId of ["../../package.json", "run-does-not-exist"]) {
    const result = await client.callTool({
      name: "uda_get_evidence",
      arguments: { runId },
    });
    assert.equal(isError(result), true);
  }
});

test("uda_get_resources rejects an unrelated PID", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_get_resources",
    arguments: { pid: 999 },
  });
  assert.equal(isError(result), true);
  assert.equal(body(result).error.code, ERROR_CODES.UNRELATED_PROCESS);
});

test("uda_get_resources accepts the app's own PID", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_get_resources",
    arguments: { pid: 4242 },
  });
  assert.equal(isError(result), false);
  assert.equal(body(result).data.main.pid, 4242);
});

test("uda_run_test refuses a release build and a real profile", async (t) => {
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const app = makeApp(profile);
  const realState = app.state.bind(app);
  app.state = async () => {
    const snapshot = await realState();
    snapshot.info = { ...snapshot.info, debug: false };
    return snapshot;
  };
  const connected = await connect({ app });
  t.after(async () => {
    await connected.client.close();
    await connected.server.close();
  });
  const release = await connected.client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "state" },
  });
  assert.equal(isError(release), true);
  assert.equal(body(release).error.code, ERROR_CODES.UNSUPPORTED_PLATFORM);

  app.state = async () => {
    const snapshot = await realState();
    snapshot.info = { ...snapshot.info, debug: true, dataRoot: REAL_PROFILE };
    return snapshot;
  };
  const real = await connected.client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "state" },
  });
  assert.equal(isError(real), true);
  assert.equal(body(real).error.code, ERROR_CODES.REAL_PROFILE_WRITE_REFUSED);
});

test("uda_cleanup_test stops the active run and releases its session slot", async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const runner = async (scenario, params, id) => {
    session.beginRun({ runId: id, scenarioId: scenario, realInput: false });
    await gate;
    session.finishRun(id, "finished");
    return {
      runId: id,
      passed: true,
      evidence: null,
      warnings: [],
      error: null,
    };
  };
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const session = createSession();
  const connected = await connect({ app: makeApp(profile), session, runner });
  t.after(async () => {
    await connected.client.close();
    await connected.server.close();
  });

  const active = connected.client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "state" },
  });
  for (let i = 0; i < 50 && !session.activeRunId; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(session.activeRunId);
  const cleanup = await connected.client.callTool({
    name: "uda_cleanup_test",
    arguments: {},
  });
  assert.equal(body(cleanup).data.stopped, true);
  assert.equal(session.activeRunId, null);
  release();
  await active;
});

test("uda_cleanup_test refuses to terminate an app it did not launch", async (t) => {
  const { client } = await setup(t);
  const result = await client.callTool({
    name: "uda_cleanup_test",
    arguments: { closeApp: true },
  });
  assert.equal(isError(result), true);
  assert.equal(body(result).error.code, ERROR_CODES.CLEANUP_REFUSED);
  assert.equal(body(result).data.appClosed, false);
});

test("a restarted MCP session cannot claim an earlier run for cleanup", async (t) => {
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const first = await connect({
    app: makeApp(profile),
    session: createSession(),
  });
  const run = await first.client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "validate-good" },
  });
  const id = body(run).runId;
  await first.client.close();
  await first.server.close();

  const second = await connect({
    app: makeApp(profile),
    session: createSession(),
  });
  const cleanup = await second.client.callTool({
    name: "uda_cleanup_test",
    arguments: { runId: id },
  });
  assert.equal(isError(cleanup), true);
  assert.equal(body(cleanup).error.code, ERROR_CODES.EVIDENCE_NOT_FOUND);
  fs.rmSync(evidencePath(id), { force: true });
  await second.client.close();
  await second.server.close();
});

test("a restarted MCP session cannot retrieve an earlier run's evidence", async (t) => {
  const profile = makeProfile();
  t.after(() => removeProfile(profile));
  const first = await connect({
    app: makeApp(profile),
    session: createSession(),
  });
  const run = await first.client.callTool({
    name: "uda_run_test",
    arguments: { scenario: "validate-good" },
  });
  const id = body(run).runId;
  await first.client.close();
  await first.server.close();

  const second = await connect({
    app: makeApp(profile),
    session: createSession(),
  });
  const evidence = await second.client.callTool({
    name: "uda_get_evidence",
    arguments: { runId: id },
  });
  assert.equal(isError(evidence), true);
  assert.equal(body(evidence).error.code, ERROR_CODES.EVIDENCE_NOT_FOUND);
  fs.rmSync(evidencePath(id), { force: true });
  await second.client.close();
  await second.server.close();
});
