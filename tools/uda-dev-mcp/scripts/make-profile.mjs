// Creates the disposable profile used by the MCP acceptance run.
//
// It refuses to touch anything outside tools/uda-dev-mcp/work/profiles and
// requires a marker file before replacing an existing profile, so a mistyped
// path cannot delete user data.

import fs from "node:fs";
import path from "node:path";
import { PROFILE_ROOT } from "../src/paths.mjs";

const target = path.resolve(
  process.argv[2] ?? path.join(PROFILE_ROOT, "acceptance"),
);
const root = path.resolve(PROFILE_ROOT);
const relative = path.relative(root, target);
if (relative.startsWith("..") || path.isAbsolute(relative)) {
  console.error(`refusing profile outside ${root}: ${target}`);
  process.exit(2);
}
if (fs.existsSync(target)) {
  if (!fs.existsSync(path.join(target, ".uda-mcp-profile"))) {
    console.error(`refusing to replace an unmarked directory: ${target}`);
    process.exit(3);
  }
  fs.rmSync(target, { recursive: true, force: true });
}
fs.mkdirSync(path.join(target, "workflows"), { recursive: true });
fs.mkdirSync(path.join(target, "macros"), { recursive: true });
fs.writeFileSync(
  path.join(target, ".uda-mcp-profile"),
  "disposable MCP profile\n",
);

const now = "2026-10-30T00:00:00Z";
for (let i = 0; i < 42; i += 1) {
  const id = `w-synth-${String(i).padStart(3, "0")}`;
  const doc = {
    schemaVersion: 2,
    id,
    name: `Synthetic workflow ${String(i).padStart(3, "0")}`,
    createdAt: now,
    modifiedAt: now,
    variables: [],
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      {
        id: "n-delay",
        type: "delay",
        durationMs: 10,
        position: { x: 280, y: 160 },
      },
      { id: "end-1", type: "end", position: { x: 480, y: 160 } },
    ],
    edges: [
      { id: "e-1", source: "start-1", target: "n-delay" },
      { id: "e-2", source: "n-delay", target: "end-1" },
    ],
  };
  fs.writeFileSync(
    path.join(target, "workflows", `${id}.json`),
    `${JSON.stringify(doc, null, 2)}\n`,
  );
}

const macro = {
  schemaVersion: 1,
  id: "m-uda-dev",
  name: "MCP tiny key",
  createdAt: now,
  modifiedAt: now,
  events: [
    { delayMs: 0, type: "keyDown", key: "E" },
    { delayMs: 20, type: "keyUp", key: "E" },
  ],
};
fs.writeFileSync(
  path.join(target, "macros", `${macro.id}.json`),
  `${JSON.stringify(macro, null, 2)}\n`,
);

console.log(
  JSON.stringify({
    profile: target,
    workflows: 42,
    macros: 1,
    macroId: macro.id,
  }),
);
