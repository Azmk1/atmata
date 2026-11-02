// RETIRED in Phase 4A.5.
//
// This historical runner contained a recorder lease probe and script-file evaluation.
// It is not an input-free acceptance path and must not be used. The supported
// development MCP exposes fixed read-only/state/simulation tools through
// tools/uda-dev-mcp instead.

console.error(
  "acceptance.mjs is RETIRED: use tools/uda-dev-mcp for input-free scenarios",
);
process.exit(25);
