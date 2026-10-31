// Reproducible local measurements for the development MCP.
//
// Requires the debug app to be running against an approved disposable profile on
// its test-only devtools port. It performs read-only queries and input-free
// simulations only; it never sends OS input.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { EVIDENCE_ROOT } from "../src/paths.mjs";

const serverPath = new URL("../src/index.mjs", import.meta.url);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath.pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  stderr: "pipe",
});
const client = new Client({ name: "uda-dev-mcp-bench", version: "0.0.0" });

const started = performance.now();
await client.connect(transport);
const connectMs = performance.now() - started;
const discoveredAt = performance.now();
const { tools } = await client.listTools();
const discoveryMs = performance.now() - discoveredAt;

function bytes(value) {
  return Buffer.byteLength(
    typeof value === "string" ? value : JSON.stringify(value),
    "utf8",
  );
}

async function body(name, args) {
  const call = await client.callTool({ name, arguments: args });
  const value = call.structuredContent ?? JSON.parse(call.content[0].text);
  return { call, value, bytes: bytes(call.content[0].text) };
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    count: values.length,
    min: Math.round(sorted[0] * 10) / 10,
    median: Math.round(pick(0.5) * 10) / 10,
    p95: Math.round(pick(0.95) * 10) / 10,
    max: Math.round(sorted.at(-1) * 10) / 10,
  };
}

const state = await body("uda_get_state", {});
if (state.value.outcome !== "ok") {
  console.error(JSON.stringify(state.value, null, 2));
  await client.close();
  process.exit(2);
}

const stateLatency = [];
let stateBytes = 0;
for (let i = 0; i < 50; i += 1) {
  const at = performance.now();
  const result = await body("uda_get_state", {});
  stateLatency.push(performance.now() - at);
  stateBytes = result.bytes;
}

const validationLatency = [];
let validationBytes = 0;
for (let i = 0; i < 20; i += 1) {
  const at = performance.now();
  const result = await body("uda_validate_workflow", {
    fixture: "valid-counted-loop.json",
  });
  validationLatency.push(performance.now() - at);
  validationBytes = result.bytes;
}

const runLatency = [];
let runBytes = 0;
let runsPassed = 0;
for (let i = 0; i < 20; i += 1) {
  const at = performance.now();
  const result = await body("uda_run_test", {
    scenario: "dry-run-counted-loop",
  });
  runLatency.push(performance.now() - at);
  runBytes = result.bytes;
  if (result.value.data?.passed === true) runsPassed += 1;
}

function sampleProcess() {
  const script = `
$p = Get-Process -Id ${transport.pid} -ErrorAction Stop
[ordered]@{
  pid = $p.Id
  threads = $p.Threads.Count
  handles = $p.HandleCount
  privateMB = [math]::Round($p.PrivateMemorySize64 / 1MB, 2)
  workingSetMB = [math]::Round($p.WorkingSet64 / 1MB, 2)
  cpuSeconds = [math]::Round($p.CPU, 3)
} | ConvertTo-Json -Compress`;
  return JSON.parse(
    execFileSync("powershell", ["-NoProfile", "-Command", script], {
      encoding: "utf8",
      timeout: 15_000,
    }).trim(),
  );
}

const idleBefore = sampleProcess();
const idleStarted = performance.now();
await new Promise((resolve) => setTimeout(resolve, 5_000));
const idleAfter = sampleProcess();
const idleSeconds = (performance.now() - idleStarted) / 1000;
const cpuDelta = Math.max(0, idleAfter.cpuSeconds - idleBefore.cpuSeconds);
const cores = os.cpus().length;
const idle = {
  windowSeconds: Math.round(idleSeconds * 10) / 10,
  cpuSeconds: Math.round(cpuDelta * 1000) / 1000,
  cpuPercentOfOneCore: Math.round((cpuDelta / idleSeconds) * 1000) / 10,
  cpuPercentOfAllCores:
    Math.round((cpuDelta / idleSeconds / cores) * 1000) / 100,
  ...idleAfter,
};

const report = {
  measuredAt: new Date().toISOString(),
  serverPid: transport.pid,
  tools: tools.map((tool) => tool.name),
  connectMs: Math.round(connectMs * 10) / 10,
  discoveryMs: Math.round(discoveryMs * 10) / 10,
  state: { latencyMs: stats(stateLatency), resultBytes: stateBytes },
  validation: {
    latencyMs: stats(validationLatency),
    resultBytes: validationBytes,
  },
  dryRun: {
    runs: runLatency.length,
    passed: runsPassed,
    latencyMs: stats(runLatency),
    resultBytes: runBytes,
  },
  idle,
  node: process.version,
  platform: `${process.platform} ${process.arch}`,
};

fs.mkdirSync(EVIDENCE_ROOT, { recursive: true });
const file = path.join(EVIDENCE_ROOT, `bench-${Date.now().toString(36)}.json`);
fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(
  JSON.stringify(
    { ...report, evidence: path.relative(process.cwd(), file) },
    null,
    2,
  ),
);
await client.close();
