// The six-tool MCP surface. Every tool validates its own inputs before touching
// the app or filesystem; no tool accepts a shell command, arbitrary CDP expression,
// arbitrary path, process ID or screen coordinate.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  ERROR_CODES,
  McpToolError,
  assertTool,
  envelope,
  newRequestId,
  toToolResult,
  toolError,
} from "./result.mjs";
import {
  assertDocumentBound,
  assertRunId,
  loadFixture,
  readEvidence,
} from "./paths.mjs";
import { SCENARIO_IDS, createScenarioRunner } from "./scenarios.mjs";

const SERVER_NAME = "uda-dev-mcp";
const SERVER_VERSION = "0.1.0";

function runId() {
  return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function appUnavailable(error) {
  return new McpToolError(
    ERROR_CODES.APP_NOT_RUNNING,
    error instanceof Error ? error.message : String(error),
  );
}

function validateDocumentArgs({ fixture, document }) {
  assertTool(
    (fixture === undefined) !== (document === undefined),
    ERROR_CODES.INVALID_ARGUMENT,
    "provide exactly one of fixture or document",
  );
  if (fixture !== undefined) {
    const loaded = loadFixture(fixture);
    return { document: loaded, fixture };
  }
  assertTool(
    document && typeof document === "object" && !Array.isArray(document),
    ERROR_CODES.INVALID_WORKFLOW,
    "document must be a workflow object",
  );
  assertDocumentBound(document);
  return { document, fixture: null };
}

function validationData(result, document, fixture) {
  return {
    valid: result.valid === true,
    schemaVersion: document.schemaVersion ?? null,
    fixture,
    nodeCount: Array.isArray(document.nodes) ? document.nodes.length : 0,
    edgeCount: Array.isArray(document.edges) ? document.edges.length : 0,
    variables: Array.isArray(document.variables)
      ? document.variables.map((variable) => ({
          name: variable?.name ?? null,
          kind: variable?.kind ?? null,
        }))
      : [],
    issues: result.issue ? [result.issue] : [],
    durationMs: result.durationMs ?? null,
  };
}

export function createServer({
  app,
  session,
  runner = createScenarioRunner({ app, session }),
} = {}) {
  assertTool(app, ERROR_CODES.HARNESS_FAILED, "MCP server needs an app client");
  assertTool(session, ERROR_CODES.HARNESS_FAILED, "MCP server needs a session");

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { maxToolInputElements: 50_000 },
  );

  server.registerTool(
    "uda_get_state",
    {
      title: "Inspect Universal Automation state",
      description:
        "Read the running debug app's own status: process identity, workflow runner, tools, lease owner, target lock and last error. Returns a structured unavailable status instead of launching the app.",
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async () => {
      const requestId = newRequestId();
      try {
        const snapshot = await app.state();
        if (!snapshot.available) {
          return toToolResult(
            envelope({
              tool: "uda_get_state",
              requestId,
              outcome: "unavailable",
              data: snapshot,
              error: {
                code: ERROR_CODES.APP_NOT_RUNNING,
                message: "the debug app is not reachable",
              },
            }),
          );
        }
        return toToolResult(
          envelope({
            tool: "uda_get_state",
            requestId,
            data: snapshot,
          }),
        );
      } catch (error) {
        return toToolResult(
          envelope({
            tool: "uda_get_state",
            requestId,
            outcome: "unavailable",
            data: { available: false },
            error: {
              code: ERROR_CODES.APP_NOT_RUNNING,
              message: error instanceof Error ? error.message : String(error),
            },
          }),
        );
      }
    },
  );

  server.registerTool(
    "uda_validate_workflow",
    {
      title: "Validate a workflow",
      description:
        "Validate a fixture from the MCP allowlist or a bounded workflow document with the app's authoritative Rust planner. Nothing executes and nothing is imported into the user library.",
      inputSchema: {
        fixture: z.string().optional(),
        document: z.record(z.string(), z.unknown()).optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      const requestId = newRequestId();
      try {
        const { document, fixture } = validateDocumentArgs(args);
        let result;
        try {
          result = await app.validate(document);
        } catch (error) {
          throw appUnavailable(error);
        }
        const data = validationData(result, document, fixture);
        return toToolResult(
          envelope({
            tool: "uda_validate_workflow",
            requestId,
            data,
            warnings:
              document.schemaVersion === 1
                ? [
                    "schema 1 is readable and is upgraded only when the user saves it",
                  ]
                : [],
          }),
        );
      } catch (error) {
        return toToolResult(
          toolError("uda_validate_workflow", requestId, error),
          { isError: true },
        );
      }
    },
  );

  server.registerTool(
    "uda_run_test",
    {
      title: "Run an allowlisted acceptance scenario",
      description:
        "Run one fixed, bounded, input-free scenario against the debug app. Scenarios only use disposable profiles and approved workflow fixtures; no scenario sends OS input or starts an automation engine.",
      inputSchema: {
        scenario: z.string(),
        parameters: z.record(z.string(), z.unknown()).optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      const requestId = newRequestId();
      const id = runId();
      try {
        assertTool(
          SCENARIO_IDS.includes(args.scenario),
          ERROR_CODES.INVALID_SCENARIO,
          "unknown test scenario",
          { known: SCENARIO_IDS },
        );
        const parameters = args.parameters ?? {};
        assertTool(
          JSON.stringify(parameters).length <= 8_000,
          ERROR_CODES.INVALID_ARGUMENT,
          "scenario parameters are too large",
        );
        const result = await runner(args.scenario, parameters, id);
        return toToolResult(
          envelope({
            tool: "uda_run_test",
            requestId,
            runId: id,
            outcome: result.passed ? "ok" : "failed",
            data: result,
            warnings: result.warnings ?? [],
            error: result.error ?? null,
          }),
          { isError: result.passed !== true },
        );
      } catch (error) {
        return toToolResult(toolError("uda_run_test", requestId, error), {
          isError: true,
        });
      }
    },
  );

  server.registerTool(
    "uda_get_evidence",
    {
      title: "Get MCP test evidence",
      description:
        "Read the bounded structured evidence for a run previously started by this MCP server. Only MCP-owned run IDs are accepted; arbitrary paths are impossible.",
      inputSchema: { runId: z.string() },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ runId: id }) => {
      const requestId = newRequestId();
      try {
        assertRunId(id);
        assertTool(
          session.getRun(id),
          ERROR_CODES.EVIDENCE_NOT_FOUND,
          "that run is not owned by this MCP session",
        );
        const evidence = readEvidence(id);
        return toToolResult(
          envelope({
            tool: "uda_get_evidence",
            requestId,
            runId: id,
            data: evidence,
          }),
        );
      } catch (error) {
        return toToolResult(toolError("uda_get_evidence", requestId, error), {
          isError: true,
        });
      }
    },
  );

  server.registerTool(
    "uda_get_resources",
    {
      title: "Inspect test process resources",
      description:
        "Measure the running debug app and its directly attributable WebView2 children. A caller-supplied PID is rejected unless it is the app PID reported by the app itself.",
      inputSchema: {
        pid: z.number().int().positive().optional(),
        includeWebView: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ pid, includeWebView }) => {
      const requestId = newRequestId();
      try {
        const info = await app.info();
        assertTool(
          info,
          ERROR_CODES.APP_NOT_RUNNING,
          "the app did not report its identity",
        );
        if (pid !== undefined) {
          assertTool(
            pid === Number(info.pid),
            ERROR_CODES.UNRELATED_PROCESS,
            "the supplied PID is not the app process reported by the app",
          );
        }
        const data = await app.resources({
          includeWebView: includeWebView !== false,
        });
        return toToolResult(
          envelope({
            tool: "uda_get_resources",
            requestId,
            data,
            warnings: [
              "WebView2 rows are direct children only; working set includes shared pages.",
            ],
          }),
        );
      } catch (error) {
        return toToolResult(toolError("uda_get_resources", requestId, error), {
          isError: true,
        });
      }
    },
  );

  server.registerTool(
    "uda_cleanup_test",
    {
      title: "Clean up MCP-owned test state",
      description:
        "Stop the current MCP-started workflow and release the target lock it acquired. It never terminates an app or a target it did not spawn, and never deletes the real profile or evidence.",
      inputSchema: {
        runId: z.string().optional(),
        closeApp: z.boolean().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: false,
      },
    },
    async ({ runId: requestedRunId, closeApp }) => {
      const requestId = newRequestId();
      const report = {
        stopped: false,
        unlocked: false,
        appClosed: false,
        targetsClosed: false,
        evidencePreserved: true,
        ownedProcesses: [],
        deletions: [],
      };
      try {
        if (requestedRunId !== undefined) {
          assertRunId(requestedRunId);
          assertTool(
            session.getRun(requestedRunId),
            ERROR_CODES.EVIDENCE_NOT_FOUND,
            "that run is not owned by this MCP session",
          );
        }
        if (session.activeRunId) {
          const activeRunId = session.activeRunId;
          if (requestedRunId && activeRunId !== requestedRunId) {
            throw new McpToolError(
              ERROR_CODES.CLEANUP_REFUSED,
              "the requested run is not the active run",
            );
          }
          report.stopped = await app.stop();
          if (report.stopped) session.finishRun(activeRunId, "cancelled");
        }
        if (session.lockedHwnd !== null) {
          await app.unlockTarget();
          session.markUnlocked();
          report.unlocked = true;
        }
        if (closeApp === true) {
          return toToolResult(
            envelope({
              tool: "uda_cleanup_test",
              requestId,
              outcome: "refused",
              data: report,
              error: {
                code: ERROR_CODES.CLEANUP_REFUSED,
                message:
                  "this MCP did not launch the app, so it will not terminate it; close the app yourself",
              },
            }),
            { isError: true },
          );
        }
        return toToolResult(
          envelope({
            tool: "uda_cleanup_test",
            requestId,
            data: report,
            warnings: [
              "the app and target were started outside this MCP process and are left running",
            ],
          }),
        );
      } catch (error) {
        return toToolResult(toolError("uda_cleanup_test", requestId, error), {
          isError: true,
        });
      }
    },
  );

  return server;
}
