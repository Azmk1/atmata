// Small machine-readable wrapper around the existing desktop acceptance drivers.
//
// It deliberately exposes a fixed scenario registry, not a general command runner:
// a future MCP adapter can call these operations without gaining arbitrary input
// injection or shell access. Input-sending phases must provide their own preflight
// result through `preflight()` before the scenario runs.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const harnessRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(harnessRoot);

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function cdp(args, timeout = 60000, input = undefined) {
  const stdout = execFileSync(process.execPath, ["cdp.mjs", ...args], {
    cwd: harnessRoot,
    encoding: "utf8",
    timeout,
    input,
  }).trim();
  if (stdout.startsWith("{") || stdout.startsWith("[")) {
    return JSON.parse(stdout);
  }
  return stdout;
}

export function cdpOp(operation, payload = undefined, timeout = 60000) {
  const input = payload === undefined ? undefined : JSON.stringify(payload);
  return cdp(["op", operation], timeout, input);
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
