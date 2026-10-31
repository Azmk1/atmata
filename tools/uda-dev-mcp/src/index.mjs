#!/usr/bin/env node
// stdin/stdout is the MCP transport. Diagnostics and fatal errors go to stderr.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createAppClient } from "./app.mjs";
import { createSession } from "./session.mjs";
import { createServer } from "./server.mjs";
import { SCENARIO_IDS } from "./scenarios.mjs";
import {
  EVIDENCE_ROOT,
  FIXTURE_ROOT,
  HARNESS_ROOT,
  MCP_ROOT,
  PROFILE_ROOT,
  REAL_PROFILE,
  REPO_ROOT,
} from "./paths.mjs";

if (process.argv.includes("--health")) {
  console.log(
    JSON.stringify(
      {
        server: "uda-dev-mcp",
        version: "0.1.0",
        node: process.version,
        repoRoot: REPO_ROOT,
        mcpRoot: MCP_ROOT,
        harnessRoot: HARNESS_ROOT,
        fixtureRoot: FIXTURE_ROOT,
        evidenceRoot: EVIDENCE_ROOT,
        profileRoot: PROFILE_ROOT,
        realProfile: REAL_PROFILE,
        scenarios: SCENARIO_IDS,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const app = createAppClient();
const session = createSession();
const server = createServer({ app, session });

process.on("uncaughtException", (error) => {
  console.error(`uda-dev-mcp fatal: ${error.stack ?? error.message}`);
  process.exit(1);
});
process.on("unhandledRejection", (error) => {
  console.error(`uda-dev-mcp rejection: ${error?.stack ?? String(error)}`);
  process.exit(1);
});

await server.connect(new StdioServerTransport());
console.error(
  `uda-dev-mcp ${SERVER_VERSION_FOR_LOG()} ready; ${SCENARIO_IDS.length} scenarios`,
);

function SERVER_VERSION_FOR_LOG() {
  return "0.1.0";
}
