import test from "node:test";
import assert from "node:assert/strict";
import {
  MUTATING_COMMANDS,
  NAV_LABELS,
  OPERATION_NAMES,
  READ_ONLY_COMMANDS,
  assertCommandAllowed,
  assertNavLabel,
  assertOperationAllowed,
  assertTestId,
} from "./lib/cdp-policy.mjs";
import { buildCdpOperation } from "./lib/cdp-ops.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveEvidenceOutput } from "./lib/evidence-path.mjs";

test("cdp exposes only fixed read-only diagnostics and operations", () => {
  for (const command of READ_ONLY_COMMANDS) {
    assert.doesNotThrow(() => assertCommandAllowed(command), command);
  }
  for (const command of [
    "eval",
    "evalfile",
    "click",
    "set",
    "soak",
    "mouse",
    "drag",
  ]) {
    assert.throws(() => assertCommandAllowed(command), /disabled/, command);
  }
});

test("every known mutation command is denied and no read-only command is listed twice", () => {
  assert.equal(new Set(READ_ONLY_COMMANDS).size, READ_ONLY_COMMANDS.length);
  for (const command of MUTATING_COMMANDS) {
    assert.throws(() => assertCommandAllowed(command), /disabled/, command);
  }
});

test("navigation is limited to application pages", () => {
  for (const label of NAV_LABELS)
    assert.doesNotThrow(() => assertNavLabel(label));
  for (const label of [
    "Start",
    "Emergency Stop",
    "Record",
    "Run workflow",
    "",
  ]) {
    assert.throws(() => assertNavLabel(label), /allowlist/, label);
  }
});

test("app operations are a fixed allowlist, not expression evaluation", () => {
  for (const name of OPERATION_NAMES) {
    assert.doesNotThrow(() => assertOperationAllowed(name), name);
  }
  for (const name of ["eval", "workflow_run", "workflow_stop", ""]) {
    assert.throws(() => assertOperationAllowed(name), /allowlist/, name);
  }
  assert.doesNotThrow(() => buildCdpOperation("app-state"));
  assert.doesNotThrow(() => buildCdpOperation("app-stop"));
  assert.throws(
    () => buildCdpOperation("app-state", { extra: true }),
    /does not accept/,
  );
  assert.throws(
    () => buildCdpOperation("app-validate", {}),
    /workflow document/,
  );
  assert.throws(
    () => buildCdpOperation("app-validate", { document: [] }),
    /workflow document/,
  );
  assert.doesNotThrow(() =>
    buildCdpOperation("app-validate", {
      document: { schemaVersion: 2, nodes: [], edges: [] },
    }),
  );
});

test("test identifiers cannot break out of the selector string", () => {
  assert.doesNotThrow(() => assertTestId("wf-status"));
  assert.doesNotThrow(() => assertTestId("wf-node-n-1"));
  for (const id of ["", "a'b", 'a"]', "a b", "a\\b"]) {
    assert.throws(() => assertTestId(id), /test identifier/, id);
  }
});

test("screenshot paths stay below the evidence directory", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uda-evidence-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const nested = resolveEvidenceOutput(root, "nested/shot.png");
  assert.equal(
    nested,
    path.join(fs.realpathSync.native(root), "nested", "shot.png"),
  );
  assert.throws(
    () => resolveEvidenceOutput(root, "../escape.png"),
    /outside the evidence/,
  );
  assert.throws(
    () => resolveEvidenceOutput(root, path.join(os.tmpdir(), "uda-escape.png")),
    /outside the evidence/,
  );
  fs.writeFileSync(nested, "png");
  assert.throws(
    () => resolveEvidenceOutput(root, "nested/shot.png"),
    /overwrite/,
  );
});
