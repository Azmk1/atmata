// Desktop acceptance driver for the running Tauri app.
//
// The app is launched with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222
// so its webview can be driven over the devtools protocol. This is a test-only launch flag:
// a normal production launch never opens a debugging port.
//
// Why not UIA: WebView2 disables its accessibility tree after the last UIA client detaches,
// and it does not come back without restarting the app. That makes UIA unusable for a long
// acceptance run. This driver is also the check that the data-testid identifiers are
// addressable from an automated desktop client.
//
// Phase 4A.4: the supported transport is read-only. Commands that evaluate arbitrary
// JavaScript, click controls or synthesize webview mouse/keys are disabled before they
// can reach the page. Page navigation is limited to the fixed application pages.
//
// Usage: node cdp.mjs <command> [args...]
//   shot <path>                    save a PNG of the webview (visual review)
//   text <testid>                  print the element's text content
//   nav <label>                    navigate to an allowlisted application page
//   state                          print state, counters and any error text
//   wf                             print the workflow-runner snapshot
//   wait <testid> <text> [ms]      wait until the element's text equals <text>
//   ready [ms]                     wait for the webview to mount

import { readFileSync, writeFileSync } from "node:fs";
import {
  assertCommandAllowed,
  assertNavLabel,
  assertReadOnlyExpression,
} from "./lib/cdp-policy.mjs";

const ENDPOINT = "http://127.0.0.1:9222";
const APP_TITLE = "Universal Desktop Automation";

const REQUEST_TIMEOUT_MS = 5000;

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
    // A confirm()/alert() blocks the page until it is answered, which would also block
    // any command that triggered it. Answer it the way a user would, and record it so
    // the run can report what was asked.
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
    // Every request is bounded, so a wedged webview can never hang the suite.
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
  const evaluate = async (expression, timeoutMs) => {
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
  // Page.enable is what delivers javascriptDialogOpening events.
  await send("Page.enable", {});
  return { evaluate, send, dialogs, close: () => ws.close() };
}

const q = (id) => `document.querySelector('[data-testid="${id}"]')`;

const COMMANDS = {
  eval: async (cdp, [expression]) => {
    assertReadOnlyExpression(expression);
    return cdp.evaluate(expression);
  },

  // Evaluates a script file in the page. Multi-step acceptance scenarios live in files,
  // which keeps their JSON and quoting out of the shell command line.
  evalfile: async (cdp, [path]) => {
    if (!path) throw new Error("evalfile needs a script path");
    return cdp.evaluate(readFileSync(path, "utf8"), 30000);
  },

  // Captures the app's own webview. Used for visual review because a screen grab of the
  // window races with whatever else is on the desktop; this always shows the app.
  shot: async (cdp, [path]) => {
    if (!path) throw new Error("shot needs an output path");
    const reply = await cdp.send("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    const data = reply.result?.data;
    if (!data) throw new Error("the webview returned no image");
    writeFileSync(path, Buffer.from(data, "base64"));
    return `saved ${path}`;
  },

  // Answers a dialog that is currently blocking the page (normally handled automatically).
  dialog: async (cdp, [action]) => {
    await cdp.send("Page.handleJavaScriptDialog", {
      accept: action !== "dismiss",
    });
    return `dialog ${action ?? "accept"}`;
  },

  // Scrolls a control into the middle of the scrolling page, so a real click or
  // drag lands inside the visible webview instead of below the fold.
  scrollTo: async (cdp, [id]) =>
    cdp.evaluate(`(() => {
      const el = ${q(id)};
      if (!el) throw new Error("no element with data-testid '${id}'");
      el.scrollIntoView({ block: "center", inline: "nearest" });
      return "scrolled to ${id}";
    })()`),

  // Real mouse events at webview coordinates, for React Flow's canvas.
  mouse: async (cdp, [x, y]) => {
    const at = { x: Number(x), y: Number(y) };
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...at,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...at,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    return `clicked at ${at.x},${at.y}`;
  },

  // Drags between two webview points. Used for moving a node and for panning the canvas.
  drag: async (cdp, [x1, y1, x2, y2]) => {
    const a = { x: Number(x1), y: Number(y1) };
    const b = { x: Number(x2), y: Number(y2) };
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...a });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...a,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: a.x + ((b.x - a.x) * i) / steps,
        y: a.y + ((b.y - a.y) * i) / steps,
        button: "left",
        buttons: 1,
      });
      await new Promise((r) => setTimeout(r, 15));
    }
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...b,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await new Promise((r) => setTimeout(r, 200));
    return `dragged ${x1},${y1} -> ${x2},${y2}`;
  },

  // One wheel tick at a point, for zooming the workflow canvas.
  wheel: async (cdp, [x, y, delta]) => {
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: Number(x),
      y: Number(y),
      deltaX: 0,
      deltaY: Number(delta),
    });
    await new Promise((r) => setTimeout(r, 250));
    return `wheel ${delta} at ${x},${y}`;
  },

  // Drags from one node's output handle to another node's input handle. React Flow only
  // creates a connection from real pointer events, so this goes through CDP input rather
  // than calling the app's state directly.
  // Node ids are preferred (`n-…`); a node type still works for single-node tests.
  // The optional handle ids let a condition's true/false output or a loop's
  // body/exit output be selected explicitly.
  connect: async (cdp, [from, to, fromHandle = "next", toHandle = "next"]) => {
    const points = await cdp.evaluate(`(() => {
      document.querySelector('[data-testid="wf-canvas"]')?.scrollIntoView({ block: "center", inline: "nearest" });
      const node = (key) =>
        document.querySelector('.react-flow__node[data-id="' + key + '"]') ??
        document.querySelector('[data-testid="wf-node-' + key + '"]');
      const a = node(${JSON.stringify(from)})?.querySelector(
        '.react-flow__handle.source[data-handleid="' + ${JSON.stringify(fromHandle)} + '"]',
      ) ?? node(${JSON.stringify(from)})?.querySelector('.react-flow__handle.source');
      const b = node(${JSON.stringify(to)})?.querySelector(
        '.react-flow__handle.target[data-handleid="' + ${JSON.stringify(toHandle)} + '"]',
      ) ?? node(${JSON.stringify(to)})?.querySelector('.react-flow__handle.target');
      if (!a || !b) throw new Error("connection handles not found: ${from} -> ${to}");
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return {
        ax: ra.x + ra.width / 2, ay: ra.y + ra.height / 2,
        bx: rb.x + rb.width / 2, by: rb.y + rb.height / 2,
      };
    })()`);
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: points.ax,
      y: points.ay,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: points.ax,
      y: points.ay,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      await cdp.send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: points.ax + ((points.bx - points.ax) * i) / steps,
        y: points.ay + ((points.by - points.ay) * i) / steps,
        button: "left",
        buttons: 1,
      });
      await new Promise((r) => setTimeout(r, 15));
    }
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: points.bx,
      y: points.by,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await new Promise((r) => setTimeout(r, 250));
    return `dragged ${from} -> ${to}`;
  },

  // Clicks the centre of a workflow node, selecting it in the inspector.
  selectNode: async (cdp, [type]) => {
    const point = await cdp.evaluate(`(() => {
      const el = document.querySelector('[data-testid="wf-node-${type}"]');
      if (!el) throw new Error("no workflow node of type ${type}");
      el.scrollIntoView({ block: "center", inline: "nearest" });
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: point.x,
      y: point.y,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: point.x,
      y: point.y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: point.x,
      y: point.y,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await new Promise((r) => setTimeout(r, 200));
    return `selected ${type}`;
  },

  // Compact workflow-runner snapshot, so an acceptance step does not need six round-trips.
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

  click: async (cdp, [id]) =>
    cdp.evaluate(`(() => {
      const el = ${q(id)};
      if (!el) throw new Error("no element with data-testid '${id}'");
      if (el.disabled) throw new Error("element '${id}' is disabled");
      el.click();
      return "clicked ${id}";
    })()`),

  set: async (cdp, [id, value]) =>
    cdp.evaluate(`(() => {
      const el = ${q(id)};
      if (!el) throw new Error("no element with data-testid '${id}'");
      const proto = el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(
        el instanceof HTMLSelectElement ? "change" : "input",
        { bubbles: true },
      ));
      return "set ${id} = " + el.value;
    })()`),

  // Same as click, but for a button addressed by its visible text (settings page).
  clickText: async (cdp, [text]) =>
    cdp.evaluate(`(() => {
      const el = [...document.querySelectorAll("button")]
        .find((b) => (b.textContent || "").trim() === ${JSON.stringify(text)});
      if (!el) throw new Error("no button labelled ${text}");
      if (el.disabled) throw new Error("button '${text}' is disabled");
      el.click();
      return "clicked ${text}";
    })()`),

  // Sets a field addressed by its accessible name (aria-label), for the settings page.
  setLabel: async (cdp, [label, value]) =>
    cdp.evaluate(`(() => {
      const el = document.querySelector('[aria-label="' + ${JSON.stringify(label)} + '"]');
      if (!el) throw new Error("no field labelled ${label}");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")
        .set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return "set ${label} = " + el.value;
    })()`),

  // Reads a field addressed by its accessible name.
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
    // React commits asynchronously, so wait for the page heading to change.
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

  // Repeats Start/Stop through the real UI controls. Runs inside the page, so 100 cycles
  // do not pay the cost of 200 driver round-trips.
  soak: async (cdp, [cycles, gap]) => {
    const count = Number(cycles ?? 100);
    const pause = Number(gap ?? 80);
    return cdp.evaluate(
      `(async () => {
        const start = document.querySelector('[data-testid="clicker-start"]');
        const stop = document.querySelector('[data-testid="clicker-stop"]');
        if (!start || !stop) throw new Error("Auto Clicker controls are not mounted");
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        let starts = 0;
        let stops = 0;
        for (let i = 0; i < ${count}; i++) {
          if (!start.disabled) { start.click(); starts++; }
          await sleep(${pause});
          if (!stop.disabled) { stop.click(); stops++; }
          await sleep(${pause});
        }
        return { cycles: ${count}, starts, stops };
      })()`,
      180000,
    );
  },

  // Waits for the webview to finish mounting the app after a launch or reload.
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
};

const [command, ...args] = process.argv.slice(2);
try {
  assertCommandAllowed(command);
  if (command === "nav") assertNavLabel(args[0]);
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
  cdp = await connect();
  const result = await run(cdp, args);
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
  // Close the debugger socket explicitly and exit, so WebView2's devtools endpoint
  // never keeps a half-open client that would make later runs hang.
  try {
    cdp?.close();
  } catch {
    /* already gone */
  }
  setTimeout(() => process.exit(process.exitCode ?? 0), 50);
}
