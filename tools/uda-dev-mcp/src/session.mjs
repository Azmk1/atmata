// Minimal in-memory session tracking. The MCP never spawns the app or a target,
// so it never claims ownership of one. It records only what it observed and what
// it locked, which is enough to stop its own run and release its own target lock.

import crypto from "node:crypto";
import { ERROR_CODES, McpToolError } from "./result.mjs";

export function createSession({
  now = () => new Date(),
  randomUUID = crypto.randomUUID,
} = {}) {
  const id = randomUUID();
  const startedAt = now().toISOString();
  const runs = new Map();
  let activeRunId = null;
  let realInputActive = false;
  let lockedHwnd = null;

  return {
    id,
    startedAt,

    beginRun({ runId, scenarioId, realInput }) {
      if (activeRunId) {
        throw new McpToolError(
          ERROR_CODES.DUPLICATE_RUN,
          "another MCP test run is already active",
          { activeRunId },
        );
      }
      if (realInput && realInputActive) {
        throw new McpToolError(
          ERROR_CODES.DUPLICATE_RUN,
          "another real-input scenario is already active",
        );
      }
      activeRunId = runId;
      realInputActive = Boolean(realInput);
      runs.set(runId, {
        runId,
        scenarioId,
        realInput: Boolean(realInput),
        startedAt: now().toISOString(),
        status: "running",
      });
    },

    finishRun(runId, status = "finished") {
      const run = runs.get(runId);
      if (run) {
        run.status = status;
        run.endedAt = now().toISOString();
      }
      if (activeRunId === runId) activeRunId = null;
      realInputActive = false;
    },

    markLocked(hwnd) {
      lockedHwnd = hwnd;
    },

    markUnlocked() {
      lockedHwnd = null;
    },

    get lockedHwnd() {
      return lockedHwnd;
    },

    get activeRunId() {
      return activeRunId;
    },

    get realInputActive() {
      return realInputActive;
    },

    getRun(runId) {
      return runs.get(runId) ?? null;
    },

    snapshot() {
      return {
        sessionId: id,
        startedAt,
        activeRunId,
        realInputActive,
        lockedHwnd,
        runs: [...runs.values()],
      };
    },
  };
}
