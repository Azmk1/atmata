// Small machine-readable wrapper around the existing desktop acceptance drivers.
//
// It deliberately exposes a fixed scenario registry, not a general command runner:
// a future MCP adapter can call these operations without gaining arbitrary input
// injection or shell access. Input-sending phases must provide their own preflight
// result through `preflight()` before the scenario runs.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPreflightGate } from "../../tools/uda-dev-mcp/src/preflight-gate.mjs";

export const harnessRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(harnessRoot);

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function cdp(args, timeout = 60000) {
  const stdout = execFileSync(process.execPath, ["cdp.mjs", ...args], {
    cwd: harnessRoot,
    encoding: "utf8",
    timeout,
  }).trim();
  if (stdout.startsWith("{") || stdout.startsWith("[")) {
    return JSON.parse(stdout);
  }
  return stdout;
}

export function cdpEval(expression, timeout = 60000) {
  return cdp(["eval", expression], timeout);
}

/** Runs the DPI-aware target preflight. Refuses to proceed when it fails. */
export function preflight({
  readyFile = "keytarget.ready.json",
  clickX,
  clickY,
  clientX,
  clientY,
} = {}) {
  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    join(harnessRoot, "Preflight.ps1"),
    "-ReadyFile",
    readyFile,
  ];
  if (Number.isInteger(clickX)) args.push("-ClickX", String(clickX));
  if (Number.isInteger(clickY)) args.push("-ClickY", String(clickY));
  if (Number.isInteger(clientX)) args.push("-ClientX", String(clientX));
  if (Number.isInteger(clientY)) args.push("-ClientY", String(clientY));
  try {
    const detail = execFileSync("powershell", args, {
      cwd: harnessRoot,
      encoding: "utf8",
      timeout: 20000,
    }).trim();
    return {
      performed: true,
      passed: detail.startsWith("PREFLIGHT OK"),
      detail,
    };
  } catch (error) {
    const detail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    return { performed: true, passed: false, detail: detail || String(error) };
  }
}

/**
 * Authorize one real-input action from a fresh target preflight. The ticket is tied to
 * the parsed HWND/PID/title and the intended client point, expires quickly, and is
 * consumed before the action starts. This is the direct-harness counterpart to the
 * MCP scenario gate; neither exposes a general-purpose input command.
 */
export async function runGatedInput({
  scenarioId,
  readyFile = "keytarget.ready.json",
  clientX,
  clientY,
  action,
}) {
  if (typeof action !== "function") throw new Error("action is required");
  const checked = preflight({ readyFile, clientX, clientY });
  if (!checked.passed) {
    throw new Error(checked.detail || "target preflight failed");
  }
  const match = checked.detail.match(/hwnd=(\d+) pid=(\d+) title='([^']+)'/);
  if (!match) throw new Error("preflight did not return a target identity");
  const target = {
    hwnd: Number(match[1]),
    pid: Number(match[2]),
    title: match[3],
  };
  const coordinate = { mode: "window", x: clientX, y: clientY };
  const gate = createPreflightGate();
  const ticket = gate.authorize({
    scenarioId,
    target,
    coordinate,
    preflight: checked,
  });
  return gate.run(ticket, {
    scenarioId,
    target,
    coordinate,
    action: () => action({ target, coordinate, preflight: checked }),
  });
}

/** Main-process resource sample. WebView2 child memory is intentionally not summed. */
export function sampleResources() {
  const script = [
    "$p = Get-Process universal-desktop-automation -ErrorAction Stop |",
    "  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1;",
    "$p.Refresh();",
    "@{ pid = $p.Id; threads = $p.Threads.Count; handles = $p.HandleCount;",
    "   privateMB = [math]::Round($p.PrivateMemorySize64 / 1MB, 2);",
    "   workingSetMB = [math]::Round($p.WorkingSet64 / 1MB, 2) } |",
    "  ConvertTo-Json -Compress",
  ].join("\n");
  const stdout = execFileSync(
    "powershell",
    ["-NoProfile", "-Command", script],
    {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 20000,
    },
  ).trim();
  return JSON.parse(stdout);
}

export function targetLogLines() {
  const path = join(harnessRoot, "keys.log");
  if (!existsSync(path)) return 0;
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0).length;
}

export async function runScenario({ id, expected, preflight: safety, run }) {
  const startedAt = new Date().toISOString();
  const began = Date.now();
  const base = {
    scenarioId: id,
    startedAt,
    endedAt: null,
    durationMs: null,
    expected,
    actual: null,
    passed: false,
    error: null,
    safetyPreflight: safety ?? {
      performed: false,
      passed: null,
      detail: "scenario performs no OS input",
    },
    resources: null,
  };
  try {
    const result = await run();
    base.actual = result.actual ?? null;
    base.passed = result.passed !== false;
    if (result.resources) base.resources = result.resources;
    if (!base.passed) {
      base.error = { message: result.message ?? "scenario reported a failure" };
    }
  } catch (error) {
    base.passed = false;
    base.error = {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    };
  } finally {
    base.endedAt = new Date().toISOString();
    base.durationMs = Date.now() - began;
  }
  return base;
}

export function writeReport(path, results, extra = {}) {
  mkdirSync(dirname(path), { recursive: true });
  const report = {
    harness: "uda-windows-v1",
    createdAt: new Date().toISOString(),
    results,
    ...extra,
  };
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}
