// Regenerates the fixture allowlist. Run from the repository root:
//   node tools/uda-dev-mcp/scripts/build-fixtures.mjs
//
// These are complete schema-2 documents, not fragments. The invalid set is
// intentionally small and each file isolates one rejection reason.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "fixtures",
);
fs.mkdirSync(root, { recursive: true });

const now = "2026-10-30T00:00:00Z";
const pos = (i, y = 160) => ({ x: 80 + i * 180, y });
const edge = (
  id,
  source,
  target,
  sourcePort = "next",
  targetPort = "next",
) => ({
  id,
  source,
  target,
  sourcePort,
  targetPort,
});
const node = (i, id, type, extra = {}) => ({
  id,
  type,
  position: pos(i),
  ...extra,
});
const doc = (id, name, nodes, edges, variables = [], schemaVersion = 2) => ({
  schemaVersion,
  id,
  name,
  createdAt: now,
  modifiedAt: now,
  variables,
  nodes,
  edges,
});
const write = (name, value) => {
  fs.writeFileSync(
    path.join(root, name),
    `${JSON.stringify(value, null, 2)}\n`,
  );
};

const simple = doc(
  "w-uda-simple",
  "MCP simple delay",
  [
    node(0, "start-1", "start"),
    node(1, "n-delay", "delay", { durationMs: 10 }),
    node(2, "end-1", "end"),
  ],
  [edge("e-1", "start-1", "n-delay"), edge("e-2", "n-delay", "end-1")],
);

const branch = doc(
  "w-uda-branch",
  "MCP true branch presses E",
  [
    node(0, "start-1", "start"),
    node(1, "set-flag", "setVariable", {
      name: "flag",
      value: { type: "boolean", value: true },
    }),
    node(2, "cond-1", "condition", {
      condition: { left: { source: "variable", name: "flag" }, op: "isTrue" },
    }),
    node(3, "key-e", "keyPress", {
      combo: "E",
      holdMs: 40,
      count: 1,
      intervalMs: 0,
    }),
    node(
      3,
      "key-q",
      "keyPress",
      { combo: "Q", holdMs: 40, count: 1, intervalMs: 0 },
      160,
    ),
    node(4, "end-1", "end"),
  ],
  [
    edge("e-start-set", "start-1", "set-flag"),
    edge("e-set-cond", "set-flag", "cond-1"),
    edge("e-true", "cond-1", "key-e", "true"),
    edge("e-false", "cond-1", "key-q", "false"),
    edge("e-e-end", "key-e", "end-1"),
    edge("e-q-end", "key-q", "end-1"),
  ],
  [
    {
      name: "flag",
      kind: "boolean",
      initial: { type: "boolean", value: true },
    },
  ],
);

const counted = doc(
  "w-uda-counted",
  "MCP counted loop",
  [
    node(0, "start-1", "start"),
    node(1, "loop-1", "loop", { mode: { type: "count", count: 3 } }),
    node(2, "n-delay", "delay", { durationMs: 5 }),
    node(3, "end-1", "end"),
  ],
  [
    edge("e-start-loop", "start-1", "loop-1"),
    edge("e-body", "loop-1", "n-delay", "body"),
    edge("e-back", "n-delay", "loop-1", "next", "body"),
    edge("e-exit", "loop-1", "end-1", "exit"),
  ],
);

const variable = doc(
  "w-uda-variable",
  "MCP variable loop",
  [
    node(0, "start-1", "start"),
    node(1, "set-counter", "setVariable", {
      name: "counter",
      value: { type: "number", value: 0 },
    }),
    node(2, "loop-1", "loop", {
      mode: {
        type: "while",
        condition: {
          left: { source: "variable", name: "counter" },
          op: "lt",
          right: { source: "literal", value: { type: "number", value: 3 } },
        },
      },
    }),
    node(3, "key-e", "keyPress", {
      combo: "E",
      holdMs: 10,
      count: 1,
      intervalMs: 0,
    }),
    node(4, "inc-counter", "incrementVariable", { name: "counter", by: 1 }),
    node(5, "end-1", "end"),
  ],
  [
    edge("e-start-set", "start-1", "set-counter"),
    edge("e-set-loop", "set-counter", "loop-1"),
    edge("e-body", "loop-1", "key-e", "body"),
    edge("e-key-inc", "key-e", "inc-counter"),
    edge("e-back", "inc-counter", "loop-1", "next", "body"),
    edge("e-exit", "loop-1", "end-1", "exit"),
  ],
  [{ name: "counter", kind: "number", initial: { type: "number", value: 0 } }],
);

const nested = doc(
  "w-uda-nested",
  "MCP nested loops",
  [
    node(0, "start-1", "start"),
    node(1, "loop-outer", "loop", { mode: { type: "count", count: 2 } }),
    node(2, "loop-inner", "loop", { mode: { type: "count", count: 2 } }),
    node(3, "delay-inner", "delay", { durationMs: 1 }),
    node(4, "delay-outer", "delay", { durationMs: 1 }),
    node(5, "end-1", "end"),
  ],
  [
    edge("e-start-outer", "start-1", "loop-outer"),
    edge("e-outer-body", "loop-outer", "loop-inner", "body"),
    edge("e-inner-body", "loop-inner", "delay-inner", "body"),
    edge("e-inner-back", "delay-inner", "loop-inner", "next", "body"),
    edge("e-inner-exit", "loop-inner", "delay-outer", "exit"),
    edge("e-outer-back", "delay-outer", "loop-outer", "next", "body"),
    edge("e-outer-exit", "loop-outer", "end-1", "exit"),
  ],
);

const macro = doc(
  "w-uda-macro",
  "MCP condition loop and macro",
  [
    node(0, "start-1", "start"),
    node(1, "set-counter", "setVariable", {
      name: "counter",
      value: { type: "number", value: 0 },
    }),
    node(2, "loop-1", "loop", { mode: { type: "count", count: 3 } }),
    node(3, "macro-1", "runMacro", {
      macroId: "m-uda-dev",
      repeatCount: 1,
      speed: 1,
    }),
    node(4, "cond-1", "condition", {
      condition: {
        left: { source: "variable", name: "counter" },
        op: "lt",
        right: { source: "literal", value: { type: "number", value: 10 } },
      },
    }),
    node(5, "inc-counter", "incrementVariable", { name: "counter", by: 1 }),
    node(6, "join-1", "delay", { durationMs: 1 }),
    node(7, "end-1", "end"),
  ],
  [
    edge("e-start-set", "start-1", "set-counter"),
    edge("e-set-loop", "set-counter", "loop-1"),
    edge("e-body-macro", "loop-1", "macro-1", "body"),
    edge("e-macro-cond", "macro-1", "cond-1"),
    edge("e-cond-true", "cond-1", "inc-counter", "true"),
    edge("e-cond-false", "cond-1", "join-1", "false"),
    edge("e-inc-join", "inc-counter", "join-1"),
    edge("e-join-loop", "join-1", "loop-1", "next", "body"),
    edge("e-exit", "loop-1", "end-1", "exit"),
  ],
  [{ name: "counter", kind: "number", initial: { type: "number", value: 0 } }],
);

const schemaOne = {
  schemaVersion: 1,
  id: "w-uda-schema-one",
  name: "MCP schema one",
  createdAt: now,
  modifiedAt: now,
  nodes: [
    node(0, "start-1", "start"),
    node(1, "n-delay", "delay", { durationMs: 10 }),
    node(2, "end-1", "end"),
  ],
  edges: [
    { id: "e-1", source: "start-1", target: "n-delay" },
    { id: "e-2", source: "n-delay", target: "end-1" },
  ],
};

const invalidMissingEnd = doc(
  "w-uda-invalid-missing-end",
  "Invalid missing End",
  [node(0, "start-1", "start"), node(1, "n-delay", "delay", { durationMs: 1 })],
  [edge("e-1", "start-1", "n-delay")],
);

const invalidMissingFalse = doc(
  "w-uda-invalid-missing-false",
  "Invalid missing False",
  [
    node(0, "start-1", "start"),
    node(1, "cond-1", "condition", {
      condition: { left: { source: "variable", name: "flag" }, op: "isTrue" },
    }),
    node(2, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "cond-1"),
    edge("e-true", "cond-1", "end-1", "true"),
  ],
  [
    {
      name: "flag",
      kind: "boolean",
      initial: { type: "boolean", value: true },
    },
  ],
);

const invalidUndefined = doc(
  "w-uda-invalid-undefined",
  "Invalid undefined variable",
  [
    node(0, "start-1", "start"),
    node(1, "cond-1", "condition", {
      condition: {
        left: { source: "variable", name: "missing" },
        op: "isTrue",
      },
    }),
    node(2, "delay-true", "delay", { durationMs: 1 }),
    node(2, "delay-false", "delay", { durationMs: 1 }, 260),
    node(3, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "cond-1"),
    edge("e-true", "cond-1", "delay-true", "true"),
    edge("e-false", "cond-1", "delay-false", "false"),
    edge("e-true-end", "delay-true", "end-1"),
    edge("e-false-end", "delay-false", "end-1"),
  ],
  [
    {
      name: "flag",
      kind: "boolean",
      initial: { type: "boolean", value: true },
    },
  ],
);

const invalidType = doc(
  "w-uda-invalid-type",
  "Invalid type mismatch",
  [
    node(0, "start-1", "start"),
    node(1, "cond-1", "condition", {
      condition: {
        left: { source: "variable", name: "count" },
        op: "eq",
        right: { source: "literal", value: { type: "string", value: "three" } },
      },
    }),
    node(2, "delay-true", "delay", { durationMs: 1 }),
    node(2, "delay-false", "delay", { durationMs: 1 }, 260),
    node(3, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "cond-1"),
    edge("e-true", "cond-1", "delay-true", "true"),
    edge("e-false", "cond-1", "delay-false", "false"),
    edge("e-true-end", "delay-true", "end-1"),
    edge("e-false-end", "delay-false", "end-1"),
  ],
  [{ name: "count", kind: "number", initial: { type: "number", value: 0 } }],
);

const invalidCycle = doc(
  "w-uda-invalid-cycle",
  "Invalid uncontrolled cycle",
  [
    node(0, "start-1", "start"),
    node(1, "delay-a", "delay", { durationMs: 1 }),
    node(2, "cond-1", "condition", {
      condition: {
        left: { source: "literal", value: { type: "boolean", value: true } },
        op: "isTrue",
      },
    }),
    node(3, "delay-b", "delay", { durationMs: 1 }),
    node(4, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "delay-a"),
    edge("e-a-cond", "delay-a", "cond-1"),
    edge("e-true", "cond-1", "delay-b", "true"),
    edge("e-false", "cond-1", "end-1", "false"),
    edge("e-back", "delay-b", "cond-1"),
  ],
);

const invalidLimit = doc(
  "w-uda-invalid-limit",
  "Invalid iteration limit",
  [
    node(0, "start-1", "start"),
    node(1, "loop-1", "loop", { mode: { type: "count", count: 100000 } }),
    node(2, "n-delay", "delay", { durationMs: 1 }),
    node(3, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "loop-1"),
    edge("e-body", "loop-1", "n-delay", "body"),
    edge("e-back", "n-delay", "loop-1", "next", "body"),
    edge("e-exit", "loop-1", "end-1", "exit"),
  ],
);

const invalidUnreachable = doc(
  "w-uda-invalid-unreachable",
  "Invalid unreachable node",
  [
    node(0, "start-1", "start"),
    node(1, "end-1", "end"),
    node(2, "n-orphan", "delay", { durationMs: 1 }),
  ],
  [edge("e-start", "start-1", "end-1")],
);

const invalidDuplicate = doc(
  "w-uda-invalid-duplicate",
  "Invalid duplicate output",
  [
    node(0, "start-1", "start"),
    node(1, "cond-1", "condition", {
      condition: {
        left: { source: "literal", value: { type: "boolean", value: true } },
        op: "isTrue",
      },
    }),
    node(2, "delay-a", "delay", { durationMs: 1 }),
    node(2, "delay-b", "delay", { durationMs: 1 }, 260),
    node(3, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "cond-1"),
    edge("e-true-a", "cond-1", "delay-a", "true"),
    edge("e-true-b", "cond-1", "delay-b", "true"),
    edge("e-false", "cond-1", "end-1", "false"),
    edge("e-a-end", "delay-a", "end-1"),
    edge("e-b-end", "delay-b", "end-1"),
  ],
);

const invalidSchema = doc(
  "w-uda-invalid-schema",
  "Invalid schema one loop",
  [
    node(0, "start-1", "start"),
    node(1, "loop-1", "loop", { mode: { type: "count", count: 1 } }),
    node(2, "n-delay", "delay", { durationMs: 1 }),
    node(3, "end-1", "end"),
  ],
  [
    edge("e-start", "start-1", "loop-1"),
    edge("e-body", "loop-1", "n-delay", "body"),
    edge("e-back", "n-delay", "loop-1", "next", "body"),
    edge("e-exit", "loop-1", "end-1", "exit"),
  ],
  [],
  1,
);

const invalidMacro = doc(
  "w-uda-invalid-macro",
  "Invalid missing macro",
  [
    node(0, "start-1", "start"),
    node(1, "macro-1", "runMacro", {
      macroId: "m-does-not-exist",
      repeatCount: 1,
      speed: 1,
    }),
    node(2, "end-1", "end"),
  ],
  [edge("e-start", "start-1", "macro-1"), edge("e-end", "macro-1", "end-1")],
);

for (const [name, value] of Object.entries({
  "valid-simple.json": simple,
  "valid-branch-keys.json": branch,
  "valid-counted-loop.json": counted,
  "valid-variable-loop.json": variable,
  "valid-nested-loop.json": nested,
  "valid-macro-loop.json": macro,
  "valid-schema1.json": schemaOne,
  "invalid-missing-end.json": invalidMissingEnd,
  "invalid-missing-false.json": invalidMissingFalse,
  "invalid-undefined-variable.json": invalidUndefined,
  "invalid-type-mismatch.json": invalidType,
  "invalid-cycle.json": invalidCycle,
  "invalid-iteration-limit.json": invalidLimit,
  "invalid-unreachable.json": invalidUnreachable,
  "invalid-duplicate-output.json": invalidDuplicate,
  "invalid-schema-version.json": invalidSchema,
  "invalid-missing-macro.json": invalidMacro,
})) {
  write(name, value);
}
console.log(JSON.stringify({ fixtures: fs.readdirSync(root).length, root }));
