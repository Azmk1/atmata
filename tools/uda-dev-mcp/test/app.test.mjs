import assert from "node:assert/strict";
import test from "node:test";
import { createAppClient } from "../src/app.mjs";

test("the app client uses fixed operations, never a page-expression argument", async () => {
  const calls = [];
  const app = createAppClient({
    async invokePage(operation, payload) {
      calls.push({ operation, payload });
      if (operation === "app-state")
        return { available: true, info: { pid: 1 } };
      if (operation === "app-validate") return { valid: true };
      if (operation === "app-simulate") {
        return { status: { state: "completed" }, timedOut: false };
      }
      if (operation === "app-stop") return { ok: true };
      if (operation === "app-unlock") return { unlocked: true };
      throw new Error(`unexpected operation ${operation}`);
    },
  });

  await app.state();
  await app.validate({ schemaVersion: 2, nodes: [], edges: [] });
  await app.simulate({ schemaVersion: 2, nodes: [], edges: [] }, 1000);
  assert.equal(await app.stop(), true);
  await app.unlockTarget();

  assert.deepEqual(
    calls.map((call) => call.operation),
    ["app-state", "app-validate", "app-simulate", "app-stop", "app-unlock"],
  );
  for (const call of calls) {
    assert.equal(typeof call.operation, "string");
    assert.ok(!/eval|__TAURI_INTERNALS__/.test(call.operation));
  }
});
