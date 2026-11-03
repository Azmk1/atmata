// Adapter to the existing desktop app and acceptance harness.
//
// There is deliberately no new automation engine here. State comes from the
// app's own Tauri commands, validation from the app's Rust planner, and simulation
// from workflow_simulate. Real-input scenarios are deliberately absent: the
// PowerShell native adapter was removed in 4A.5-F, and future acceptance must use
// the application's Rust guarded path rather than a second weaker gate here.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { cdpOp } from "../../../.uda-test/lib/scenario.mjs";
import { HARNESS_ROOT } from "./paths.mjs";
import { ERROR_CODES, McpToolError, assertTool } from "./result.mjs";

const APP_TITLE = "Universal Desktop Automation";
export function readJson(pathname) {
  try {
    return JSON.parse(fs.readFileSync(pathname, "utf8"));
  } catch {
    return null;
  }
}

function pageError(error) {
  if (error && typeof error === "object") {
    if (typeof error.message === "string") return error.message;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
}

export function createAppClient({ invokePage = cdpOp } = {}) {
  const call = (operation, payload = undefined, timeout = 60_000) => {
    try {
      return invokePage(operation, payload, timeout);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        /no page target|devtools websocket|fetch failed|ECONNREFUSED|timed out/i.test(
          message,
        )
      ) {
        throw new McpToolError(
          ERROR_CODES.APP_NOT_RUNNING,
          "the debug app is not reachable on its devtools endpoint; launch it with the test-only port",
        );
      }
      throw error;
    }
  };

  function state() {
    return call("app-state");
  }

  async function info() {
    const snapshot = await state();
    if (!snapshot.available) return null;
    return snapshot.info;
  }

  async function validate(document) {
    return call("app-validate", { document });
  }

  async function simulate(document, timeoutMs = 30_000) {
    const result = await call("app-simulate", { document }, timeoutMs + 15_000);
    if (result.startError) {
      throw new McpToolError(ERROR_CODES.INVALID_WORKFLOW, result.startError);
    }
    if (result.timedOut) {
      throw new McpToolError(
        ERROR_CODES.TEST_TIMEOUT,
        "simulation did not finish",
      );
    }
    return result.status;
  }

  async function stop() {
    try {
      const result = await call("app-stop", undefined, 15_000);
      return result?.ok === true;
    } catch {
      return false;
    }
  }

  async function safetyStatus() {
    return call("app-safety", undefined, 15_000);
  }

  async function unlockTarget() {
    return call("app-unlock", undefined, 15_000);
  }

  async function resources({ includeWebView = true } = {}) {
    const appInfo = await info();
    assertTool(
      appInfo !== null,
      ERROR_CODES.APP_NOT_RUNNING,
      "the debug app does not expose app_info",
    );
    const pid = Number(appInfo.pid);
    assertTool(
      Number.isInteger(pid) && pid > 0,
      ERROR_CODES.UNRELATED_PROCESS,
      "invalid app pid",
    );
    const startedAtMs = Number(appInfo.startedAtMs);
    assertTool(
      Number.isFinite(startedAtMs),
      ERROR_CODES.UNRELATED_PROCESS,
      "app start time is unavailable",
    );
    const script = `
$pidValue = ${pid};
$started = ${Math.trunc(startedAtMs)};
$include = ${includeWebView ? "$true" : "$false"};
$p = Get-CimInstance Win32_Process -Filter "ProcessId=$pidValue" -ErrorAction SilentlyContinue;
if (-not $p) { Write-Output '{"error":"process not found"}'; exit 0 }
$exe = [IO.Path]::GetFileName([string]$p.ExecutablePath);
if ($exe -ne 'universal-desktop-automation.exe') {
  Write-Output ('{"error":"unexpected executable: ' + $exe + '"}'); exit 0
}
$created = ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds();
if ([math]::Abs($created - $started) -gt 5000) {
  Write-Output '{"error":"process creation time does not match the app"}'; exit 0
}
function Sample([int]$id) {
  $proc = Get-Process -Id $id -ErrorAction SilentlyContinue;
  if (-not $proc) { return $null }
  $proc.Refresh();
  return [ordered]@{
    pid = $proc.Id;
    name = $proc.ProcessName;
    threads = $proc.Threads.Count;
    handles = $proc.HandleCount;
    privateMB = [math]::Round($proc.PrivateMemorySize64 / 1MB, 2);
    workingSetMB = [math]::Round($proc.WorkingSet64 / 1MB, 2)
  }
}
$main = Sample $pidValue;
$children = @();
if ($include) {
  $direct = Get-CimInstance Win32_Process -Filter "ParentProcessId=$pidValue" -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -eq 'msedgewebview2.exe' } | Select-Object -ExpandProperty ProcessId;
  foreach ($child in $direct) {
    $sample = Sample ([int]$child);
    if ($sample) { $children += $sample }
  }
}
$sumPrivate = [math]::Round(($main.privateMB + (($children | Measure-Object privateMB -Sum).Sum)), 2);
$sumWorking = [math]::Round(($main.workingSetMB + (($children | Measure-Object workingSetMB -Sum).Sum)), 2);
[ordered]@{
  measuredAt = [DateTime]::UtcNow.ToString('o');
  main = $main;
  webview = $children;
  privateTotalMB = $sumPrivate;
  workingSetTotalMB = $sumWorking;
  note = 'WebView2 rows are direct children only; working set includes shared pages.'
} | ConvertTo-Json -Depth 5 -Compress
`;
    const stdout = execFileSync(
      "powershell",
      ["-NoProfile", "-Command", script],
      { cwd: HARNESS_ROOT, encoding: "utf8", timeout: 20_000 },
    ).trim();
    const parsed = JSON.parse(stdout);
    if (parsed.error) {
      throw new McpToolError(
        parsed.error.includes("executable") || parsed.error.includes("creation")
          ? ERROR_CODES.UNRELATED_PROCESS
          : ERROR_CODES.APP_NOT_RUNNING,
        parsed.error,
      );
    }
    return parsed;
  }

  return {
    call,
    state,
    info,
    validate,
    simulate,
    stop,
    safetyStatus,
    unlockTarget,
    resources,
    appTitle: APP_TITLE,
  };
}
