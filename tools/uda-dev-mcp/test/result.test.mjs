import assert from "node:assert/strict";
import test from "node:test";
import {
  ERROR_CODES,
  MAX_RESULT_CHARS,
  McpToolError,
  envelope,
  serializeEnvelope,
  toToolResult,
  toolError,
} from "../src/result.mjs";

test("envelope has stable fields", () => {
  const value = envelope({
    tool: "uda_get_state",
    requestId: "req-1",
    data: { available: true },
  });
  assert.equal(value.tool, "uda_get_state");
  assert.equal(value.requestId, "req-1");
  assert.equal(value.outcome, "ok");
  assert.ok(value.timestamp);
  assert.deepEqual(value.warnings, []);
  assert.equal(value.error, null);
});

test("large output is bounded and marked, not truncated into invalid JSON", () => {
  const value = envelope({
    tool: "uda_run_test",
    requestId: "req-2",
    data: {
      trace: Array.from({ length: 8000 }, (_, i) => ({
        step: i,
        value: `row-${i}-${"x".repeat(20)}`,
      })),
    },
  });
  const { text, truncated } = serializeEnvelope(value);
  assert.equal(truncated, true);
  assert.ok(text.length <= MAX_RESULT_CHARS);
  const parsed = JSON.parse(text);
  assert.equal(parsed.truncated, true);
  assert.equal(parsed.data.preview.length <= 2_000, true);
});

test("structured content is bounded together with the text", () => {
  const value = envelope({
    tool: "uda_run_test",
    requestId: "req-bound",
    data: {
      trace: Array.from({ length: 8000 }, (_, i) => ({
        step: i,
        value: "x".repeat(20),
      })),
    },
  });
  const result = toToolResult(value);
  assert.ok(
    JSON.stringify(result.structuredContent).length <= MAX_RESULT_CHARS,
  );
  assert.equal(result.structuredContent.truncated, true);
  assert.match(result.structuredContent.data.note, /output bound/i);
});

test("tool errors keep the stable code and do not include stack traces", () => {
  const error = new McpToolError(
    ERROR_CODES.PREFLIGHT_FAILED,
    "target is not foreground",
    {
      hwnd: 1,
    },
  );
  const value = toolError("uda_run_test", "req-3", error);
  assert.equal(value.outcome, "refused");
  assert.equal(value.error.code, ERROR_CODES.PREFLIGHT_FAILED);
  assert.equal(value.error.message, "target is not foreground");
  assert.deepEqual(value.error.details, { hwnd: 1 });
  assert.equal("stack" in value.error, false);
});

test("toToolResult carries text, structured content and isError", () => {
  const value = envelope({ tool: "x", requestId: "r", data: { ok: true } });
  const result = toToolResult(value, { isError: true });
  assert.equal(result.isError, true);
  assert.equal(result.content[0].type, "text");
  assert.equal(JSON.parse(result.content[0].text).data.ok, true);
  assert.equal(result.structuredContent.data.ok, true);
});
