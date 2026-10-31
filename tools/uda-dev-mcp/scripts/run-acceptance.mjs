// Input-free acceptance runner. The debug app must already be running against
// an approved disposable profile, with its test-only devtools port open.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverPath = new URL("../src/index.mjs", import.meta.url);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath.pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  stderr: "pipe",
});
const client = new Client({ name: "uda-acceptance", version: "0.0.0" });
await client.connect(transport);

const scenarios = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "state",
      "validate-good",
      "validate-bad",
      "schema-migration",
      "dry-run-condition",
      "dry-run-counted-loop",
      "dry-run-variable-loop",
      "dry-run-nested-loop",
      "dry-run-macro",
      "profile-integrity",
      "resource-soak",
    ];
const rows = [];
for (const scenario of scenarios) {
  const started = Date.now();
  const result = await client.callTool(
    { name: "uda_run_test", arguments: { scenario } },
    undefined,
    { timeout: 180_000 },
  );
  const body = result.structuredContent ?? JSON.parse(result.content[0].text);
  rows.push({
    scenario,
    passed: body.data?.passed === true,
    error: body.error?.code ?? null,
    durationMs: Date.now() - started,
    runId: body.runId ?? null,
    actual: body.data?.evidence?.actual ?? null,
  });
  console.log(JSON.stringify(rows.at(-1)));
}
await client.close();
if (rows.some((row) => !row.passed)) process.exit(1);
