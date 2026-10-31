import test from "node:test";
import assert from "node:assert/strict";
import { createPreflightGate } from "../src/preflight-gate.mjs";

const target = { hwnd: 1234, pid: 99, title: "UDA Key Target (test)" };
const coordinate = { mode: "window", x: 100, y: 100 };
const passed = { performed: true, passed: true, detail: "PREFLIGHT OK" };

function gateAt(clock, ttlMs = 1000) {
  return createPreflightGate({ now: () => clock.value, ttlMs });
}

test("a failed preflight cannot create a ticket or run an action", async () => {
  const gate = createPreflightGate();
  let calls = 0;
  assert.throws(
    () =>
      gate.authorize({
        scenarioId: "macro",
        target,
        coordinate,
        preflight: { performed: true, passed: false, detail: "no foreground" },
      }),
    /successful preflight/,
  );
  await assert.rejects(
    gate.run(undefined, {
      scenarioId: "macro",
      target,
      coordinate,
      action: () => {
        calls += 1;
      },
    }),
    /missing/,
  );
  assert.equal(calls, 0);
});

test("a stale ticket is refused and consumed", async () => {
  const clock = { value: 10_000 };
  const gate = gateAt(clock, 50);
  const ticket = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  clock.value += 51;
  let calls = 0;
  await assert.rejects(
    gate.run(ticket, {
      scenarioId: "macro",
      target,
      coordinate,
      action: () => {
        calls += 1;
      },
    }),
    /expired/,
  );
  assert.equal(calls, 0);
  assert.equal(gate.hasTicket(), false);
});

test("a target identity mismatch is refused", async () => {
  const gate = createPreflightGate();
  const ticket = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  let calls = 0;
  await assert.rejects(
    gate.run(ticket, {
      scenarioId: "macro",
      target: { ...target, pid: target.pid + 1 },
      coordinate,
      action: () => {
        calls += 1;
      },
    }),
    /different target/,
  );
  assert.equal(calls, 0);
});

test("a coordinate mismatch is refused", async () => {
  const gate = createPreflightGate();
  const ticket = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  let calls = 0;
  await assert.rejects(
    gate.run(ticket, {
      scenarioId: "macro",
      target,
      coordinate: { ...coordinate, x: 101 },
      action: () => {
        calls += 1;
      },
    }),
    /different coordinate/,
  );
  assert.equal(calls, 0);
});

test("a ticket is one-use even when the authorized action fails", async () => {
  const gate = createPreflightGate();
  const ticket = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  let calls = 0;
  await assert.rejects(
    gate.run(ticket, {
      scenarioId: "macro",
      target,
      coordinate,
      action: () => {
        calls += 1;
        throw new Error("interrupted");
      },
    }),
    /interrupted/,
  );
  await assert.rejects(
    gate.run(ticket, {
      scenarioId: "macro",
      target,
      coordinate,
      action: () => {
        calls += 1;
      },
    }),
    /already used/,
  );
  assert.equal(calls, 1);
});

test("a newer preflight invalidates an earlier ticket", async () => {
  const gate = createPreflightGate();
  const old = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  const fresh = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  await assert.rejects(
    gate.run(old, {
      scenarioId: "macro",
      target,
      coordinate,
      action: () => {},
    }),
    /stale/,
  );
  let runs = 0;
  await gate.run(fresh, {
    scenarioId: "macro",
    target,
    coordinate,
    action: () => {
      runs += 1;
    },
  });
  assert.equal(runs, 1);
});

test("the exact scenario and coordinate are supplied to the action", async () => {
  const gate = createPreflightGate();
  const ticket = gate.authorize({
    scenarioId: "macro",
    target,
    coordinate,
    preflight: passed,
  });
  const seen = await gate.run(ticket, {
    scenarioId: "macro",
    target,
    coordinate,
    action: (authorized) => ({
      scenario: authorized.scenarioId,
      target: authorized.target.hwnd,
      coordinate: authorized.coordinate,
    }),
  });
  assert.deepEqual(seen, {
    scenario: "macro",
    target: target.hwnd,
    coordinate,
  });
});
