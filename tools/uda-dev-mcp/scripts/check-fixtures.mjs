// Requires the debug app on port 9222. Checks every fixture against the actual
// Rust planner and fails if a valid fixture is rejected or an invalid one passes.

import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { FIXTURE_ROOT } from "../src/paths.mjs";

const serverPath = new URL("../src/index.mjs", import.meta.url);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath.pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  stderr: "pipe",
});
const client = new Client({ name: "uda-fixture-check", version: "0.0.0" });
await client.connect(transport);

const files = fs
  .readdirSync(FIXTURE_ROOT)
  .filter((name) => name.endsWith(".json"))
  .sort();
const results = [];
for (const fixture of files) {
  const call = await client.callTool({
    name: "uda_validate_workflow",
    arguments: { fixture },
  });
  const body = call.structuredContent ?? JSON.parse(call.content[0].text);
  const expected = fixture.startsWith("valid-");
  const actual = body.data?.valid === true;
  results.push({
    fixture,
    expected,
    actual,
    passed: expected === actual,
    issue: body.data?.issues?.[0]?.message ?? null,
    error: body.error ?? null,
  });
}
console.log(JSON.stringify(results, null, 2));
await client.close();
if (results.some((row) => !row.passed)) process.exit(1);
