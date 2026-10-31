// Creates a disposable workflow library for lifecycle tests.
//
// Usage: node .uda-test/scripts/make-synthetic-profile.js <profile-dir> [count]
//
// The documents are deliberately minimal but valid schema-2 workflows:
// Start -> Delay -> End. Nothing here comes from the real user profile, and the
// script refuses to write over an existing workflow file.

import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2];
const count = Number(process.argv[3] ?? 42);
if (!dir) {
  console.error("usage: make-synthetic-profile.js <profile-dir> [count]");
  process.exit(2);
}
if (!Number.isInteger(count) || count < 1 || count > 500) {
  console.error("count must be an integer from 1 to 500");
  process.exit(2);
}

const workflows = path.join(dir, "workflows");
const macros = path.join(dir, "macros");
fs.mkdirSync(workflows, { recursive: true });
fs.mkdirSync(macros, { recursive: true });

const now = "2026-10-30T00:00:00Z";
for (let i = 0; i < count; i++) {
  const id = `w-synth-${String(i).padStart(3, "0")}`;
  const target = path.join(workflows, `${id}.json`);
  if (fs.existsSync(target)) {
    console.error(`refusing to overwrite existing workflow: ${target}`);
    process.exit(1);
  }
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
  fs.writeFileSync(target, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

console.log(
  JSON.stringify({ profile: path.resolve(dir), workflows: count, macros: 0 }),
);
