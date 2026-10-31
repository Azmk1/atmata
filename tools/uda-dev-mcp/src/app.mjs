// Adapter to the existing desktop app and acceptance harness.
//
// There is deliberately no new automation engine here. State comes from the
// app's own Tauri commands, validation from the app's Rust planner, simulation
// from workflow_simulate, and real input from workflow_run after the existing
// DPI-aware target preflight and target lock.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { cdpEval } from "../../../.uda-test/lib/scenario.mjs";
import { HARNESS_ROOT } from "./paths.mjs";
import { ERROR_CODES, McpToolError, assertTool } from "./result.mjs";

const APP_TITLE = "Universal Desktop Automation";
const REAL_TARGET_TITLE = "UDA Key Target (test)";
const READY_FILE = path.join(HARNESS_ROOT, "keytarget.ready.json");

export function readJson(pathname) {
  try {
    return JSON.parse(fs.readFileSync(pathname, "utf8"));
  } catch {
    return null;
  }
}

export function targetReadyInfo() {
  const info = readJson(READY_FILE);
  if (!info) {
    throw new McpToolError(
      ERROR_CODES.PREFLIGHT_FAILED,
      "the approved KeyTarget window is not running",
    );
  }
  const logPath = path.resolve(String(info.logPath ?? ""));
  assertTool(
    logPath.startsWith(path.resolve(HARNESS_ROOT) + path.sep),
    ERROR_CODES.PATH_REFUSED,
    "target log path is outside the harness",
  );
  return { ...info, logPath };
}

/**
 * Run the existing DPI-aware preflight with the target's own centre as the point.
 * That is stronger than a fixed coordinate: the point is recomputed from the
 * target rectangle, and the topmost window at that point must be the target.
 */
export function runTargetPreflight() {
  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    path.join(HARNESS_ROOT, "Preflight.ps1"),
    "-ReadyFile",
    "keytarget.ready.json",
    "-ClickCenter",
  ];
  try {
    const detail = execFileSync("powershell", args, {
      cwd: HARNESS_ROOT,
      encoding: "utf8",
      timeout: 20_000,
    }).trim();
    return {
      performed: true,
      passed: detail.startsWith("PREFLIGHT OK"),
      detail,
    };
  } catch (error) {
    const detail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    return {
      performed: true,
      passed: false,
      detail: detail || String(error),
    };
  }
}

export function readTargetLog() {
  const info = targetReadyInfo();
  const lines = fs.existsSync(info.logPath)
    ? fs
        .readFileSync(info.logPath, "utf8")
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
    : [];
  return { info, lines };
}

/** Count key transitions by name. Raw log text is never returned to the client. */
export function targetKeyCounts(lines) {
  const counts = {};
  for (const line of lines) {
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const kind = parts[1];
    if (kind !== "DOWN" && kind !== "UP") continue;
    const key = parts[2];
    const current = counts[key] ?? { down: 0, up: 0 };
    current[kind.toLowerCase()] += 1;
    counts[key] = current;
  }
  return counts;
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

function invokeExpression(document) {
  return `(async () => {
    const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const doc = ${JSON.stringify(document)};
    try {
      await invoke("workflow_simulate", { document: doc });
    } catch (error) {
      return JSON.stringify({
        startError: (error && (error.message || error.toString())) || "simulation refused"
      });
    }
    let status = null;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      status = await invoke("workflow_status", {});
      if (!["running", "stopping"].includes(status.state)) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    return JSON.stringify({ status, timedOut: Date.now() >= deadline });
  })()`;
}

function realExpression(document) {
  return `(async () => {
    const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
    const doc = ${JSON.stringify(document)};
    try {
      await invoke("workflow_run", { document: doc });
    } catch (error) {
      return JSON.stringify({
        startError: (error && (error.message || error.toString())) || "run refused"
      });
    }
    let status = null;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      status = await invoke("workflow_status", {});
      if (!["running", "stopping"].includes(status.state)) break;
      await new Promise((r) => setTimeout(r, 25));
    }
    return JSON.stringify({ status, timedOut: Date.now() >= deadline });
  })()`;
}

export function createAppClient({
  evalPage = cdpEval,
  preflight = runTargetPreflight,
} = {}) {
  const call = (expression, timeout = 60_000) => {
    try {
      return evalPage(expression, timeout);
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
    return call(`(async () => {
      const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
      const safe = async (cmd, args = {}) => {
        try { return { value: await invoke(cmd, args) }; }
        catch (error) { return { error: String(error) }; }
      };
      const info = await safe("app_info");
      if (info.error) {
        return JSON.stringify({
          available: true,
          info: null,
          warning: "the running build does not expose app_info"
        });
      }
      const [workflow, clicker, keyPresser, recorder, playback, safety, lease, settings, hotkeyError] =
        await Promise.all([
          safe("workflow_status"), safe("clicker_status"), safe("key_presser_status"),
          safe("recorder_status"), safe("macro_playback_status"), safe("input_safety_status"),
          safe("input_lease_status"), safe("settings_get"), safe("hotkey_status")
        ]);
      return JSON.stringify({
        available: true,
        at: new Date().toISOString(),
        info: info.value,
        workflow: workflow.value ?? { error: workflow.error },
        clicker: clicker.value ?? { error: clicker.error },
        keyPresser: keyPresser.value ?? { error: keyPresser.error },
        recorder: recorder.value ?? { error: recorder.error },
        playback: playback.value ?? { error: playback.error },
        safety: safety.value ?? { error: safety.error },
        lease: lease.value ?? { error: lease.error },
        settings: settings.value
          ? {
              hotkeyWorkflowId: settings.value.hotkeyWorkflowId,
              hotkeyMacroId: settings.value.hotkeyMacroId,
              startWorkflowShortcut: settings.value.startWorkflowShortcut,
              stopWorkflowShortcut: settings.value.stopWorkflowShortcut,
              toggleWorkflowShortcut: settings.value.toggleWorkflowShortcut,
              emergencyStopShortcut: settings.value.emergencyStopShortcut
            }
          : { error: settings.error },
        hotkeyError: hotkeyError.value ?? null
      });
    })()`);
  }

  async function info() {
    const snapshot = await state();
    if (!snapshot.available) return null;
    return snapshot.info;
  }

  async function validate(document) {
    return call(`(async () => {
      const invoke = (cmd, args = {}) => window.__TAURI_INTERNALS__.invoke(cmd, args);
      const doc = ${JSON.stringify(document)};
      const started = performance.now();
      let error = null;
      let issue = null;
      try { await invoke("workflow_validate", { document: doc }); }
      catch (e) { error = e && typeof e === "object" ? e : { message: String(e) }; }
      try { issue = await invoke("workflow_check", { document: doc }); }
      catch (e) { if (!error) error = e && typeof e === "object" ? e : { message: String(e) }; }
      return JSON.stringify({
        valid: error === null,
        error,
        issue,
        durationMs: Math.round((performance.now() - started) * 10) / 10
      });
    })()`);
  }

  async function simulate(document, timeoutMs = 30_000) {
    const result = await call(invokeExpression(document), timeoutMs + 15_000);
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

  async function runReal(document, timeoutMs = 30_000) {
    const result = await call(realExpression(document), timeoutMs + 15_000);
    if (result.startError) {
      throw new McpToolError(ERROR_CODES.INVALID_WORKFLOW, result.startError);
    }
    if (result.timedOut) {
      throw new McpToolError(
        ERROR_CODES.TEST_TIMEOUT,
        "real workflow did not finish",
      );
    }
    return result.status;
  }

  async function stop() {
    try {
      return await call(
        `(async () => { await window.__TAURI_INTERNALS__.invoke("workflow_stop"); return true; })()`,
        15_000,
      );
    } catch {
      return false;
    }
  }

  async function safetyStatus() {
    return call(
      `(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke("input_safety_status")))()`,
      15_000,
    );
  }

  async function lockTarget(hwnd) {
    return call(
      `(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke("input_safety_lock", { hwnd: ${JSON.stringify(hwnd)} })))()`,
      15_000,
    );
  }

  async function unlockTarget() {
    return call(
      `(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke("input_safety_unlock")))()`,
      15_000,
    );
  }

  async function findTarget() {
    const targets = await call(
      `(async () => JSON.stringify(await window.__TAURI_INTERNALS__.invoke("input_safety_list")))()`,
      15_000,
    );
    const matches = targets.filter(
      (target) =>
        target.title === REAL_TARGET_TITLE &&
        target.available === true &&
        target.foreground === true,
    );
    assertTool(
      matches.length === 1,
      ERROR_CODES.TARGET_NOT_FOREGROUND,
      "the approved KeyTarget must be the single foreground target",
      { matches: matches.length, expected: REAL_TARGET_TITLE },
    );
    return matches[0];
  }

  function preflightTarget() {
    const result = preflight();
    assertTool(
      result.passed,
      ERROR_CODES.PREFLIGHT_FAILED,
      result.detail || "target preflight failed",
      { preflight: result.detail },
    );
    return result;
  }

  async function prepareTarget() {
    const before = targetReadyInfo();
    const preflightResult = preflightTarget();
    const target = await findTarget();
    const locked = await lockTarget(target.hwnd);
    assertTool(
      locked.locked === true &&
        locked.target &&
        locked.target.hwnd === target.hwnd,
      ERROR_CODES.TARGET_NOT_FOREGROUND,
      locked.error || "the app refused the target lock",
    );
    return { before, preflight: preflightResult, target, lock: locked };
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
    runReal,
    stop,
    safetyStatus,
    lockTarget,
    unlockTarget,
    findTarget,
    prepareTarget,
    resources,
    appTitle: APP_TITLE,
  };
}
