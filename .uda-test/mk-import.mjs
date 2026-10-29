// Turns a workflow JSON file into an in-page script that imports it through the
// editor's real "Import pasted JSON" control. Usage: node mk-import.mjs <in.json> <out.js>
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: node mk-import.mjs <workflow.json> <script.js>");
  process.exit(2);
}
const workflow = JSON.parse(readFileSync(input, "utf8"));
const script = `(async () => {
  const WF = ${JSON.stringify(workflow)};
  const $ = (id) => document.querySelector('[data-testid="' + id + '"]');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, what, timeout = 6000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const value = fn();
      if (value) return value;
      if (Date.now() > deadline) throw new Error("timed out waiting for " + what);
      await sleep(100);
    }
  };
  // Make sure the Workflows page is mounted.
  if (!document.querySelector("h2") || document.querySelector("h2").textContent.trim() !== "Build, connect and run") {
    const nav = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "Workflows");
    if (!nav) throw new Error("no Workflows nav button");
    nav.click();
    await waitFor(() => document.querySelector("h2") && document.querySelector("h2").textContent.trim() === "Build, connect and run", "Workflows page");
  }
  const area = await waitFor(() => $("wf-import-json"), "import textarea");
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value").set;
  setter.call(area, JSON.stringify(WF));
  area.dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(100);
  const before = $("wf-workflow-id") ? $("wf-workflow-id").textContent.trim() : "";
  $("wf-import-paste").click();
  await waitFor(
    () => ($("wf-notice") && /Imported/.test($("wf-notice").textContent)) ||
          ($("wf-error") && $("wf-error").textContent.trim().length > 0),
    "import result",
  );
  await sleep(300);
  return JSON.stringify({
    imported: !!($("wf-notice") && /Imported/.test($("wf-notice").textContent)),
    notice: $("wf-notice") ? $("wf-notice").textContent.trim() : null,
    error: $("wf-error") ? $("wf-error").textContent.trim() : null,
    name: $("wf-name") ? $("wf-name").value : null,
    id: $("wf-workflow-id") ? $("wf-workflow-id").textContent.trim() : null,
    before,
    nodes: document.querySelectorAll(".react-flow__node").length,
    edges: document.querySelectorAll(".react-flow__edge").length,
  });
})()`;
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, script);
console.log(`wrote ${output}`);
