// Read-only desktop diagnostics for the running debug app.
//
// The app is launched with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
// so its webview can be inspected over the devtools protocol. This is a test-only launch
// flag; a normal production launch never opens a debugging port.
//
// Phase 4A.5 removes generic JavaScript evaluation and every input/UI-mutation command.
// The only operations that invoke app commands are the fixed `op` names below.
//
// Usage: node cdp.mjs <command> [args...]
//   shot <path>                    save a PNG under .uda-test/evidence (visual review)
//   text <testid>                  print the element's text content
//   nav <label>                    navigate to an allowlisted application page
//   state                          print state, counters and any error text
//   wf                             print the workflow-runner snapshot
//   wait <testid> <text> [ms]      wait until the element's text equals <text>
//   ready [ms]                     wait for the webview to mount
//   op <name>                      run a fixed app operation; validate/simulate read a
//                                  bounded JSON document from stdin

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertCommandAllowed,
  assertNavLabel,
  assertOperationAllowed,
  assertTestId,
  operationNeedsInput,
} from "./lib/cdp-policy.mjs";
import { buildCdpOperation } from "./lib/cdp-ops.mjs";
import { resolveEvidenceOutput } from "./lib/evidence-path.mjs";

const ENDPOINT = "http://127.0.0.1:9222";
const APP_TITLE = "Universal Desktop Automation";
const REQUEST_TIMEOUT_MS = 5000;
const HARNESS_ROOT = path.dirname(fileURLToPath(import.meta.url));

async function connect() {
  const res = await fetch(`${ENDPOINT}/json`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const targets = await res.json();
  const page = targets.find(
    (t) => t.type === "page" && (t.title || "").includes(APP_TITLE),
  );
  if (!page) {
    throw new Error(
      `no page target titled "${APP_TITLE}" (found: ${targets.map((t) => t.title).join(", ")})`,
    );
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("devtools websocket failed"));
  });
  let nextId = 0;
  const pending = new Map();
  const dialogs = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
      return;
    }
    // A confirm()/alert() blocks the page until it is answered. This transport only
    // reads, but navigation can surface an app dialog; answer it and record it.
    if (msg.method === "Page.javascriptDialogOpening") {
      dialogs.push(msg.params.message);
      ws.send(
        JSON.stringify({
          id: ++nextId,
          method: "Page.handleJavaScriptDialog",
          params: { accept: true },
        }),
      );
    }
  };
  const send = (method, params, timeoutMs = REQUEST_TIMEOUT_MS) => {
    const id = ++nextId;
    ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  };
  const evaluate = async (expression, timeoutMs = REQUEST_TIMEOUT_MS) => {
    const reply = await send(
      "Runtime.evaluate",
      { expression, returnByValue: true, awaitPromise: true },
      timeoutMs,
    );
    if (reply.result?.exceptionDetails) {
      throw new Error(
        reply.result.exceptionDetails.exception?.description ??
          JSON.stringify(reply.result.exceptionDetails),
      );
    }
    return reply.result?.result?.value;
  };
  await send("Page.enable", {});
  return { evaluate, send, dialogs, close: () => ws.close() };
}

async function readStdin() {
  if (process.stdin.isTTY) {
    throw new Error("this operation requires a JSON document on stdin");
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

const q = (id) => {
  assertTestId(id);
  return `document.querySelector('[data-testid="${id}"]')`;
};

const COMMANDS = {
  shot: async (cdp, [output]) => {
    const target = resolveEvidenceOutput(
      path.join(HARNESS_ROOT, "evidence"),
      output,
    );
    const reply = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    const data = reply.result?.data;
    if (!data) throw new Error("the webview returned no image");
    writeFileSync(target, Buffer.from(data, "base64"), { flag: "wx" });
    return `saved ${target}`;
  },

  getLabel: async (cdp, [label]) =>
    cdp.evaluate(`(() => {
      const el = document.querySelector('[aria-label="' + ${JSON.stringify(label)} + '"]');
      return el ? el.value : null;
    })()`),

  text: async (cdp, [id]) =>
    cdp.evaluate(`(() => {
      const el = ${q(id)};
      if (!el) throw new Error("no element with data-testid '${id}'");
      return (el.textContent || "").trim();
    })()`),

  nav: async (cdp, [label]) => {
    const before = await cdp.evaluate(
      'document.querySelector("h2")?.textContent ?? ""',
    );
    const already = await cdp.evaluate(`(() => {
      const buttons = [...document.querySelectorAll("button")];
      const el = buttons.find((b) => (b.textContent || "").trim() === ${JSON.stringify(label)});
      if (!el) throw new Error("no nav button labelled ${label}");
      if (el.getAttribute("aria-current") === "page") return true;
      el.click();
      return false;
    })()`);
    if (already) return `already on ${label}`;
    const deadline = Date.now() + 5000;
    for (;;) {
      const now = await cdp.evaluate(
        'document.querySelector("h2")?.textContent ?? ""',
      );
      if (now && now !== before) return `navigated to ${label} (${now})`;
      if (Date.now() > deadline) {
        throw new Error(`page did not change after clicking "${label}"`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  },

  state: async (cdp) =>
    cdp.evaluate(`(() => {
      const read = (id) => {
        const el = document.querySelector('[data-testid="' + id + '"]');
        return el ? (el.textContent || "").trim() : null;
      };
      const pick = (selector) => {
        const el = document.querySelector(selector);
        return el ? (el.textContent || "").trim() : null;
      };
      const start = document.querySelector('[data-testid="keypresser-start"], [data-testid="clicker-start"]');
      return {
        state: read("keypresser-state") ?? read("clicker-state"),
        successful: read("keypresser-successful") ?? read("clicker-successful"),
        failed: read("keypresser-failed") ?? read("clicker-failed"),
        alert: pick('[role="alert"]'),
        note: pick('[role="note"]'),
        startDisabled: start ? start.disabled : null,
        active: read("dashboard-active"),
      };
    })()`),

  wf: async (cdp) =>
    cdp.evaluate(`(() => {
      const read = (id) => {
        const el = document.querySelector('[data-testid="' + id + '"]');
        return el ? (el.textContent || "").trim() : null;
      };
      return {
        page: (document.querySelector("h2")?.textContent || "").trim(),
        status: read("wf-status"),
        progress: read("wf-progress"),
        active: read("wf-active-node"),
        error: read("wf-error"),
        notice: read("wf-notice"),
        statusMessage: read("wf-status-message"),
        name: document.querySelector('[data-testid="wf-name"]')?.value ?? null,
        dirty: !!document.querySelector('[data-testid="wf-dirty"]'),
        clean: !!document.querySelector('[data-testid="wf-clean"]'),
        nodes: document.querySelectorAll(".react-flow__node").length,
        edges: document.querySelectorAll(".react-flow__edge").length,
        activeNodes: [...document.querySelectorAll(".react-flow__node [data-active]")]
          .filter((el) => el.getAttribute("data-active") === "true")
          .map((el) => el.getAttribute("data-testid")),
      };
    })()`),

  ready: async (cdp, [timeout]) => {
    const deadline = Date.now() + Number(timeout ?? 15000);
    for (;;) {
      const count = await cdp
        .evaluate("document.querySelectorAll('[data-testid]').length")
        .catch(() => 0);
      if (count > 0) return `ready (${count} testids)`;
      if (Date.now() > deadline) throw new Error("app did not mount in time");
      await new Promise((r) => setTimeout(r, 200));
    }
  },

  wait: async (cdp, [id, expected, timeout]) => {
    const deadline = Date.now() + Number(timeout ?? 10000);
    for (;;) {
      const value = await cdp.evaluate(`(() => {
        const el = ${q(id)};
        return el ? (el.textContent || "").trim() : null;
      })()`);
      if (value === expected) return `${id} = ${value}`;
      if (Date.now() > deadline) {
        throw new Error(
          `timed out waiting for ${id} = "${expected}", last value "${value}"`,
        );
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  },

  op: async (cdp, [name], payload) => {
    const expression = buildCdpOperation(name, payload);
    return cdp.evaluate(expression, 45000);
  },
};

const [command, ...args] = process.argv.slice(2);
try {
  assertCommandAllowed(command);
  if (command === "nav") assertNavLabel(args[0]);
  if (command === "op") {
    if (args.length !== 1)
      throw new Error("op needs exactly one operation name");
    assertOperationAllowed(args[0]);
  }
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exit(4);
}

const run = COMMANDS[command];
if (!run) {
  console.error(`unknown command "${command}"`);
  process.exit(2);
}

let cdp;
try {
  let payload;
  if (command === "op" && operationNeedsInput(args[0])) {
    const raw = await readStdin();
    if (raw.trim() === "") throw new Error("operation input is empty");
    try {
      payload = JSON.parse(raw);
    } catch {
      throw new Error("operation input is not valid JSON");
    }
  }
  cdp = await connect();
  const result = await run(cdp, args, payload);
  console.log(typeof result === "string" ? result : JSON.stringify(result));
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (cdp?.dialogs?.length) {
    console.log(
      `dialogs accepted (${cdp.dialogs.length}): ${cdp.dialogs.join(" | ")}`,
    );
  }
  try {
    cdp?.close();
  } catch {
    /* already gone */
  }
  setTimeout(() => process.exit(process.exitCode ?? 0), 50);
}
