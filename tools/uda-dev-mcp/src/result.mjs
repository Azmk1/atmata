// Common machine-readable result envelope for every tool.
//
// The client sees one JSON object, never a raw terminal transcript. Output is
// bounded before it reaches the model context, and every failure has a stable
// code so a caller can branch without parsing prose.

export const MAX_RESULT_CHARS = 64_000;
export const MAX_EVIDENCE_BYTES = 256 * 1024;

export const ERROR_CODES = Object.freeze({
  APP_NOT_RUNNING: "APP_NOT_RUNNING",
  INVALID_WORKFLOW: "INVALID_WORKFLOW",
  INVALID_SCENARIO: "INVALID_SCENARIO",
  INVALID_ARGUMENT: "INVALID_ARGUMENT",
  PREFLIGHT_FAILED: "PREFLIGHT_FAILED",
  TARGET_NOT_FOREGROUND: "TARGET_NOT_FOREGROUND",
  TEST_TIMEOUT: "TEST_TIMEOUT",
  LEASE_CONFLICT: "LEASE_CONFLICT",
  EVIDENCE_NOT_FOUND: "EVIDENCE_NOT_FOUND",
  UNSUPPORTED_PLATFORM: "UNSUPPORTED_PLATFORM",
  CLEANUP_REFUSED: "CLEANUP_REFUSED",
  UNRELATED_PROCESS: "UNRELATED_PROCESS",
  PATH_REFUSED: "PATH_REFUSED",
  DUPLICATE_RUN: "DUPLICATE_RUN",
  REAL_PROFILE_WRITE_REFUSED: "REAL_PROFILE_WRITE_REFUSED",
  HARNESS_FAILED: "HARNESS_FAILED",
});

export class McpToolError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = "McpToolError";
    this.code = code;
    this.details = details;
  }
}

export function assertTool(condition, code, message, details) {
  if (!condition) throw new McpToolError(code, message, details);
}

export function timestamp() {
  return new Date().toISOString();
}

/** Build one envelope. `error` must already be plain JSON data. */
export function envelope({
  tool,
  requestId,
  runId = undefined,
  outcome = "ok",
  data = null,
  warnings = [],
  error = null,
}) {
  return {
    tool,
    requestId,
    ...(runId ? { runId } : {}),
    outcome,
    timestamp: timestamp(),
    data,
    warnings,
    error,
  };
}

export function toolError(tool, requestId, error) {
  const code =
    error instanceof McpToolError ? error.code : ERROR_CODES.HARNESS_FAILED;
  return envelope({
    tool,
    requestId,
    outcome: error instanceof McpToolError ? "refused" : "failed",
    warnings: [],
    error: {
      code,
      message: error instanceof Error ? error.message : String(error),
      ...(error instanceof McpToolError && error.details
        ? { details: error.details }
        : {}),
    },
  });
}

function clean(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Serialize an envelope and enforce the output cap. A giant trace is replaced by
 * a short preview rather than truncating JSON into an unparseable string.
 */
export function serializeEnvelope(value) {
  const original = clean(value);
  let text = JSON.stringify(original, null, 2);
  if (text.length <= MAX_RESULT_CHARS) {
    return { text, truncated: false, value: original };
  }
  const preview = text.slice(0, 2_000);
  const bounded = clean(value);
  bounded.truncated = true;
  bounded.data = {
    note: "Result exceeded the MCP output bound; inspect the evidence by run ID.",
    preview,
  };
  bounded.warnings = [
    ...(Array.isArray(bounded.warnings) ? bounded.warnings : []),
    `output exceeded ${MAX_RESULT_CHARS} characters and was bounded`,
  ];
  text = JSON.stringify(bounded, null, 2);
  return { text, truncated: true, value: bounded };
}

/** MCP tool result with both text and structured data. Both are bounded. */
export function toToolResult(value, { isError = false } = {}) {
  const { text, value: bounded } = serializeEnvelope(value);
  return {
    content: [{ type: "text", text }],
    structuredContent: bounded,
    isError,
  };
}

/** Best-effort stable request id for a tool call. */
export function newRequestId() {
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
