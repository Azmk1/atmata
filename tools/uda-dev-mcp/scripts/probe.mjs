// Protocol-level smoke test against the real stdio server process.
//
// Usage: node tools/uda-dev-mcp/scripts/probe.mjs [tool] [json-args]
// The app does not need to be running for tool discovery.

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverPath = new URL("../src/index.mjs", import.meta.url);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverPath.pathname.replace(/^\/([A-Za-z]:)/, "$1")],
  stderr: "pipe",
});
const client = new Client({ name: "uda-dev-mcp-probe", version: "0.0.0" });

await client.connect(transport);
const { tools } = await client.listTools();
const result = {
  discovered: tools.map((tool) => tool.name),
  schemas: Object.fromEntries(
    tools.map((tool) => [tool.name, tool.inputSchema ?? null]),
  ),
};

const tool = process.argv[2];
if (tool) {
  const args = process.argv[3] ? JSON.parse(process.argv[3]) : {};
  const call = await client.callTool({ name: tool, arguments: args });
  result.call = call;
}
console.log(JSON.stringify(result, null, 2));
await client.close();
