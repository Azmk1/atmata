import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createAppClient } from "../src/app.mjs";
import { createServer } from "../src/server.mjs";
import { createSession } from "../src/session.mjs";
import { MCP_ROOT, WORK_ROOT } from "../src/paths.mjs";

export function makeProfile() {
  const root = path.join(WORK_ROOT, `test-profile-${crypto.randomUUID()}`);
  fs.mkdirSync(path.join(root, "workflows"), { recursive: true });
  fs.mkdirSync(path.join(root, "macros"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "settings.json"),
    JSON.stringify({
      schemaVersion: 4,
      emergencyStopShortcut: "Ctrl+Alt+Shift+Pause",
    }),
  );
  return root;
}

export function removeProfile(root) {
  if (root && root.startsWith(WORK_ROOT + path.sep)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function statusFor(document, mode = "simulation") {
  const id = document.id;
  if (id === "w-uda-branch") {
    return {
      state: "completed",
      mode,
      message: null,
      progress: {
        step: 4,
        completed: 4,
        variables: { flag: { type: "boolean", value: true } },
        trace: [
          {
            action: "condition",
            event: "branch true",
            branch: "true",
            nodeId: "cond-1",
          },
          {
            action: "keyPress",
            event: "completed",
            branch: "true",
            nodeId: "key-e",
          },
        ],
      },
    };
  }
  if (id === "w-uda-counted") {
    return {
      state: "completed",
      mode,
      progress: {
        step: 7,
        variables: {},
        trace: [
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-1",
            loopIteration: 1,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "n-delay",
            loopIteration: 1,
          },
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-1",
            loopIteration: 2,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "n-delay",
            loopIteration: 2,
          },
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-1",
            loopIteration: 3,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "n-delay",
            loopIteration: 3,
          },
        ],
      },
    };
  }
  if (id === "w-uda-variable") {
    return {
      state: "completed",
      mode,
      progress: {
        step: 10,
        variables: { counter: { type: "number", value: 3 } },
        trace: [
          { action: "keyPress", event: "completed", nodeId: "key-e" },
          { action: "keyPress", event: "completed", nodeId: "key-e" },
          { action: "keyPress", event: "completed", nodeId: "key-e" },
        ],
      },
    };
  }
  if (id === "w-uda-nested") {
    return {
      state: "completed",
      mode,
      progress: {
        step: 12,
        trace: [
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-outer",
            loopIteration: 1,
          },
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-inner",
            loopIteration: 1,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "delay-inner",
            loopIteration: 1,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "delay-inner",
            loopIteration: 2,
          },
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-inner",
            loopIteration: 2,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "delay-inner",
            loopIteration: 1,
          },
          {
            action: "delay",
            event: "completed",
            nodeId: "delay-inner",
            loopIteration: 2,
          },
          {
            action: "loop",
            event: "loop body",
            nodeId: "loop-outer",
            loopIteration: 2,
          },
        ],
      },
    };
  }
  if (id === "w-uda-macro") {
    return {
      state: "completed",
      mode,
      progress: {
        step: 17,
        variables: { counter: { type: "number", value: 3 } },
        trace: [
          { action: "runMacro", event: "started", nodeId: "macro-1" },
          { action: "runMacro", event: "completed", nodeId: "macro-1" },
          { action: "runMacro", event: "started", nodeId: "macro-1" },
          { action: "runMacro", event: "completed", nodeId: "macro-1" },
          { action: "runMacro", event: "started", nodeId: "macro-1" },
          { action: "runMacro", event: "completed", nodeId: "macro-1" },
        ],
      },
    };
  }
  return {
    state: "completed",
    mode,
    progress: { step: 2, variables: {}, trace: [] },
  };
}

export function makeApp(profile = makeProfile(), overrides = {}) {
  const calls = { stop: 0, unlock: 0, lock: 0 };
  let current = {
    state: "idle",
    mode: "simulation",
    workflowId: null,
    progress: { step: 0, trace: [] },
  };
  const base = {
    async state() {
      return {
        available: true,
        at: new Date().toISOString(),
        info: {
          pid: 4242,
          version: "0.1.0",
          debug: true,
          dataRoot: profile,
          startedAtMs: 1_700_000_000_000,
        },
        workflow: current,
        clicker: { state: "idle" },
        keyPresser: { state: "idle" },
        recorder: { state: "idle" },
        playback: { state: "idle" },
        safety: { locked: false, target: null, error: null },
        lease: { owner: null },
        settings: {
          hotkeyWorkflowId: null,
          hotkeyMacroId: null,
          emergencyStopShortcut: "Ctrl+Alt+Shift+Pause",
        },
        hotkeyError: null,
      };
    },
    async info() {
      return (await this.state()).info;
    },
    async validate(document) {
      if (document.id === "w-uda-invalid-missing-end") {
        return {
          valid: false,
          error: { message: "Add an End node: the workflow needs one." },
          issue: {
            severity: "error",
            message: "Add an End node: the workflow needs one.",
            suggestion: "Add an End node.",
          },
          durationMs: 1,
        };
      }
      return { valid: true, error: null, issue: null, durationMs: 1 };
    },
    async simulate(document) {
      current = statusFor(document);
      return current;
    },
    async runReal(document) {
      current = statusFor(document, "real");
      return current;
    },
    async stop() {
      calls.stop += 1;
      current = { ...current, state: "stopped" };
      return true;
    },
    async unlockTarget() {
      calls.unlock += 1;
      return { locked: false, target: null, error: null };
    },
    async lockTarget() {
      calls.lock += 1;
      return { locked: true, target: { hwnd: 99 }, error: null };
    },
    async findTarget() {
      return {
        hwnd: 99,
        pid: 100,
        title: "UDA Key Target (test)",
        foreground: true,
      };
    },
    async prepareTarget() {
      return {
        before: { pid: 100, hwnd: 99 },
        preflight: { performed: true, passed: true, detail: "PREFLIGHT OK" },
        target: { hwnd: 99, pid: 100, title: "UDA Key Target (test)" },
        lock: { locked: true },
      };
    },
    async resources() {
      return {
        measuredAt: new Date().toISOString(),
        main: {
          pid: 4242,
          threads: 10,
          handles: 100,
          privateMB: 20,
          workingSetMB: 30,
        },
        webview: [],
        privateTotalMB: 20,
        workingSetTotalMB: 30,
      };
    },
    calls,
  };
  return Object.assign(base, overrides);
}

export async function connect({ app, session = createSession(), runner } = {}) {
  const server = createServer({ app, session, runner });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "uda-dev-mcp-test", version: "0.0.0" });
  await Promise.all([
    server.connect(serverTransport),
    client.connect(clientTransport),
  ]);
  return { server, client, session };
}

export function body(result) {
  if (result.structuredContent) return result.structuredContent;
  return JSON.parse(result.content[0].text);
}

export function isError(result) {
  return result.isError === true;
}

export { createAppClient };
