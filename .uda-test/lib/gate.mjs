// Thin Node adapter to the canonical PowerShell authorization boundary.
// It does not implement tickets, preflight or injection itself. All real input goes
// through Invoke-GatedInput.ps1, which authorizes, consumes the one-use ticket and
// invokes the injected native adapter through Layer B.

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const harnessRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const ACTIONS = new Set([
  "click",
  "combo",
  "shortcut",
  "hold",
  "barrierCancel",
  "emergency",
]);

export function buildGatedInputArgs({
  scenarioId,
  action,
  readyFile = "keytarget.ready.json",
  clientX,
  clientY,
  button = "left",
}) {
  if (
    typeof scenarioId !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(scenarioId)
  ) {
    throw new Error("scenario id is invalid");
  }
  if (!ACTIONS.has(action)) throw new Error("action is not allowlisted");
  if (
    typeof readyFile !== "string" ||
    !readyFile.endsWith(".json") ||
    readyFile.includes("..")
  ) {
    throw new Error("ready file is invalid");
  }
  const args = [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    join(harnessRoot, "Invoke-GatedInput.ps1"),
    "-Scenario",
    scenarioId,
    "-Action",
    action,
    "-ReadyFile",
    readyFile,
  ];
  if (action === "click") {
    if (!Number.isSafeInteger(clientX) || !Number.isSafeInteger(clientY)) {
      throw new Error("a click requires integer client coordinates");
    }
    if (!["left", "right", "middle"].includes(button)) {
      throw new Error("mouse button is invalid");
    }
    args.push(
      "-ClientX",
      String(clientX),
      "-ClientY",
      String(clientY),
      "-Button",
      button,
    );
  }
  return args;
}

/** Run one bounded, already-authorized scenario through the production gate. */
export function runGatedInput(options, { timeout = 20_000 } = {}) {
  const args = buildGatedInputArgs(options);
  try {
    return execFileSync("powershell", args, {
      cwd: harnessRoot,
      encoding: "utf8",
      timeout,
    }).trim();
  } catch (error) {
    const detail = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    throw new Error(detail || String(error));
  }
}

/** Read-only diagnostic. It cannot activate, raise or click a window. */
export function foregroundStatus({ clientX = 100, clientY = 100 } = {}) {
  try {
    const stdout = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        join(harnessRoot, "ForegroundStatus.ps1"),
        "-Json",
        "-ClientX",
        String(clientX),
        "-ClientY",
        String(clientY),
      ],
      { cwd: harnessRoot, encoding: "utf8", timeout: 15_000 },
    ).trim();
    return { passed: true, status: JSON.parse(stdout) };
  } catch (error) {
    const stdout = String(error.stdout ?? "").trim();
    try {
      return { passed: false, status: JSON.parse(stdout) };
    } catch {
      return {
        passed: false,
        status: null,
        detail:
          `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || String(error),
      };
    }
  }
}
