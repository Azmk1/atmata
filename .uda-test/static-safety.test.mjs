import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const harnessRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(harnessRoot);
const inputApi =
  /\b(keybd_event|mouse_event|SendInput|SetCursorPos|SendKeys)\b/;
const nativeAllowlist = new Set([
  ".uda-test/NativeInputAdapter.ps1",
  ".uda-test/ReleaseKeys.ps1",
]);
const detectorAllowlist = new Set([
  ".uda-test/static-safety.test.mjs",
  ".uda-test/tests/SenderRetirement.Tests.ps1",
]);

function trackedFiles(prefix = ".uda-test") {
  return execFileSync("git", ["ls-files", prefix], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split(/\r?\n/)
    .filter(Boolean);
}

function sourceTree() {
  const found = [];
  const visit = (relative) => {
    const absolute = path.join(repoRoot, relative);
    if (!fs.existsSync(absolute)) return;
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const child = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (
          ["evidence", "phase4a3-checks", "phase4a2-profile"].includes(
            entry.name,
          )
        )
          continue;
        visit(child);
      } else if (/\.(ps1|mjs|js)$/i.test(entry.name)) {
        found.push(child);
      }
    }
  };
  visit(".uda-test");
  return found;
}

const files = sourceTree();
const sources = new Map(
  files.map((file) => [
    file,
    fs.readFileSync(path.join(repoRoot, file), "utf8"),
  ]),
);

test("native input APIs occur only in the production adapter and fixed recovery helper", () => {
  const offenders = [...sources.entries()]
    .filter(([, source]) => inputApi.test(source))
    .map(([file]) => file)
    .filter(
      (file) => !nativeAllowlist.has(file) && !detectorAllowlist.has(file),
    );
  assert.deepEqual(offenders, []);
});

test("test files cannot import the adapter, production gate or native declarations", () => {
  const tests = files.filter(
    (file) => file.startsWith(".uda-test/tests/") || file.endsWith(".test.mjs"),
  );
  for (const file of tests) {
    if (detectorAllowlist.has(file)) continue;
    const source = sources.get(file) ?? "";
    assert.doesNotMatch(source, /NativeInputAdapter/, file);
    assert.doesNotMatch(source, /New-NativeInputAdapter/, file);
    assert.doesNotMatch(source, /Invoke-GatedInput/, file);
    assert.doesNotMatch(source, /runGatedInput/, file);
    assert.doesNotMatch(source, /DllImport/, file);
    assert.doesNotMatch(source, /Invoke-Expression|\biex\b/, file);
  }
});

test("execution and authorization contain no input primitive or adapter import", () => {
  for (const file of [
    ".uda-test/AcceptanceExecution.ps1",
    ".uda-test/AcceptanceAuthorization.ps1",
  ]) {
    assert.doesNotMatch(sources.get(file), inputApi, file);
    assert.doesNotMatch(sources.get(file), /NativeInputAdapter/, file);
  }
  assert.doesNotMatch(
    sources.get(".uda-test/AcceptanceExecution.ps1"),
    /\bfinally\s*\{/i,
  );
});

test("the old wildcard validator and direct authorization helper are gone", () => {
  const ticket = sources.get(".uda-test/AcceptanceTicket.ps1");
  assert.doesNotMatch(ticket, /Use-AcceptanceTicket/);
  assert.doesNotMatch(ticket, /GetForegroundWindow|SetForegroundWindow/);
  assert.match(ticket, /scenario is missing/);
  assert.match(ticket, /action is missing or not allowlisted/);
});

test("every retired entrypoint is terminal and has no native code", () => {
  const retired = [
    "SendClick.ps1",
    "SendCombo.ps1",
    "SendShortcut.ps1",
    "HoldShortcut.ps1",
    "BarrierCancel.ps1",
    "EmergencyAfterHold.ps1",
    "Activate.ps1",
    "EmergencyBurst.ps1",
    "HeldKeyTest.ps1",
    "PositiveClick.ps1",
    "DriveApp.ps1",
    "SafetyCancelTest.ps1",
    "SoakTest.ps1",
    "3b1-soak.ps1",
    "3b2-soak.ps1",
  ];
  for (const name of retired) {
    const source = sources.get(`.uda-test/${name}`);
    assert.match(source, /RETIRED/, name);
    assert.match(source, /exit 25/, name);
    assert.doesNotMatch(source, inputApi, name);
  }
});

test("the production adapter is referenced only by production wiring and policy", () => {
  const referenced = [...sources.entries()]
    .filter(([, source]) =>
      /New-NativeInputAdapter|NativeInputAdapter\.ps1/.test(source),
    )
    .map(([file]) => file);
  assert.deepEqual(referenced.sort(), [
    ".uda-test/Invoke-GatedInput.ps1",
    ".uda-test/NativeInputAdapter.ps1",
    ".uda-test/static-safety.test.mjs",
  ]);
});

test("the emergency recovery helper is fixed key-up recovery only", () => {
  const source = sources.get(".uda-test/ReleaseKeys.ps1");
  assert.doesNotMatch(source, /^param\s*\(/m);
  assert.doesNotMatch(source, /mouse_event|SendInput|SetCursorPos/);
  assert.match(source, /\$KEYUP\s*=\s*0x0002/);
  assert.match(
    source,
    /foreach \(\$vk in 0x11, 0x10, 0x12, 0x5B, 0x45, 0x48, 0x4B\)/,
  );
});

test("App.ps1 exposes no input-producing UI action", () => {
  const source = sources.get(".uda-test/App.ps1");
  assert.match(
    source,
    /allowedActions = @\("nav", "get", "state", "id", "ids", "dump"\)/,
  );
  assert.doesNotMatch(source, /"click"\s*\{/);
  assert.doesNotMatch(source, /"set"\s*\{/);
  assert.doesNotMatch(source, /SelectionItemPattern|\.SetValue\(/);
});

test("MCP has no real-input scenario or workflow_run call", () => {
  const mcp = trackedFiles("tools/uda-dev-mcp/src")
    .filter((file) => /\.(mjs|js)$/.test(file))
    .map((file) => fs.readFileSync(path.join(repoRoot, file), "utf8"))
    .join("\n");
  assert.doesNotMatch(mcp, /workflow_run/);
  assert.doesNotMatch(mcp, /realInput:\s*true/);
  assert.doesNotMatch(mcp, /cdpEval|evalPage/);
  assert.match(mcp, /real-input scenarios are retired from MCP/);
});

test("the supported CDP transport has no generic eval command", () => {
  const cdp = sources.get(".uda-test/cdp.mjs");
  const policy = sources.get(".uda-test/lib/cdp-policy.mjs");
  assert.doesNotMatch(cdp, /\beval\s*:/);
  assert.doesNotMatch(cdp, /evalfile/);
  assert.match(policy, /MUTATING_COMMANDS/);
  assert.doesNotMatch(policy, /assertReadOnlyExpression/);
});

test("unsafe historical acceptance runners are terminal", () => {
  const legacy = [
    ".uda-test/acceptance.mjs",
    ".uda-test/DriveApp.ps1",
    ".uda-test/SafetyCancelTest.ps1",
    ".uda-test/SoakTest.ps1",
    ".uda-test/3b1-soak.ps1",
    ".uda-test/3b2-soak.ps1",
  ];
  for (const file of legacy) {
    const source = sources.get(file);
    assert.match(source, /RETIRED/, file);
    assert.match(source, /exit 25|process\.exit\(25\)/, file);
  }
  const drive = sources.get(".uda-test/DriveApp.ps1");
  assert.doesNotMatch(drive, /InvokePattern|\.Invoke\(|SetValue/);
});

test("the recovery helper is import-safe", () => {
  const source = sources.get(".uda-test/ReleaseKeys.ps1");
  assert.match(source, /MyInvocation\.InvocationName -ne "\."/);
});

test("the production gate is called only through the authorized execution boundary", () => {
  const gate = sources.get(".uda-test/Invoke-GatedInput.ps1");
  assert.match(gate, /Invoke-AcceptanceGate/);
  assert.match(gate, /Invoke-AcceptanceExecution/);
  assert.match(gate, /NativeInputAdapter\.ps1/);
  const adapterCalls = gate.match(/New-NativeInputAdapter/g) ?? [];
  assert.equal(adapterCalls.length, 1);
});
