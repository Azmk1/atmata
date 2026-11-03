// Filesystem trust boundary for the development MCP.
//
// The server may read the repository, the approved harness and its own fixtures.
// It may write only evidence under its own directory and disposable profiles under
// the repository's test area. Every input path is resolved and checked; symlinks and
// junctions are rejected when they escape their root.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ERROR_CODES,
  MAX_EVIDENCE_BYTES,
  McpToolError,
  assertTool,
} from "./result.mjs";

export const MCP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const REPO_ROOT = path.resolve(MCP_ROOT, "..", "..");
export const HARNESS_ROOT = path.join(REPO_ROOT, ".uda-test");
export const FIXTURE_ROOT = path.join(MCP_ROOT, "fixtures");
export const EVIDENCE_ROOT = path.join(MCP_ROOT, "evidence");
export const WORK_ROOT = path.join(MCP_ROOT, "work");
export const PROFILE_ROOT = path.join(WORK_ROOT, "profiles");
export const REAL_PROFILE = path.join(
  process.env.APPDATA ??
    path.join(process.env.USERPROFILE ?? "", "AppData", "Roaming"),
  "dev.uda.desktop",
);

const RUN_ID = /^[a-z0-9][a-z0-9-]{7,63}$/;
const FIXTURE_ID = /^[a-z0-9][a-z0-9-]{1,63}\.json$/;
const MAX_JSON_BYTES = 512 * 1024;
const MAX_TREE_FILES = 5_000;
const MAX_TREE_BYTES = 4 * 1024 * 1024;

function normalize(value) {
  return path.resolve(value);
}

/**
 * True when `candidate` resolves inside `root`. Uses realpath for existing paths
 * so a symlink or NTFS junction cannot smuggle a write outside the approved root.
 */
export function isInside(root, candidate) {
  const rootPath = normalize(root);
  let rootReal;
  let candidateReal;
  try {
    rootReal = fs.realpathSync.native(rootPath);
  } catch {
    rootReal = rootPath;
  }
  try {
    candidateReal = fs.realpathSync.native(candidate);
  } catch {
    candidateReal = normalize(candidate);
  }
  const relative = path.relative(rootReal, candidateReal);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

/** Resolve a path to be created, refusing an existing symlink or an escaping parent. */
export function safeCreatePath(root, candidate) {
  const target = normalize(candidate);
  assertTool(
    isInside(root, target),
    ERROR_CODES.PATH_REFUSED,
    "path is outside the approved directory",
  );
  assertTool(
    !fs.existsSync(target) || !fs.lstatSync(target).isSymbolicLink(),
    ERROR_CODES.PATH_REFUSED,
    "refusing to write through a symbolic link",
  );
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  assertTool(
    isInside(root, parent),
    ERROR_CODES.PATH_REFUSED,
    "parent path escaped the approved directory",
  );
  return target;
}

export function isSyntheticProfile(value) {
  if (typeof value !== "string" || value.trim() === "") return false;
  const target = normalize(value);
  if (!fs.existsSync(target)) return false;
  const real = fs.realpathSync.native(target);
  if (isInside(REAL_PROFILE, real) || real === normalize(REAL_PROFILE)) {
    return false;
  }
  return isInside(HARNESS_ROOT, real) || isInside(WORK_ROOT, real);
}

export function assertSyntheticProfile(value) {
  assertTool(
    isSyntheticProfile(value),
    ERROR_CODES.REAL_PROFILE_WRITE_REFUSED,
    "the running app is not using an approved disposable profile",
    { dataRoot: value ?? null, allowed: [HARNESS_ROOT, WORK_ROOT] },
  );
}

export function fixturePath(name) {
  assertTool(
    typeof name === "string" && FIXTURE_ID.test(name),
    ERROR_CODES.INVALID_ARGUMENT,
    "fixture must be a safe name from the fixture allowlist",
  );
  const target = path.join(FIXTURE_ROOT, name);
  assertTool(
    isInside(FIXTURE_ROOT, target),
    ERROR_CODES.PATH_REFUSED,
    "fixture path escaped its directory",
  );
  assertTool(
    fs.existsSync(target),
    ERROR_CODES.INVALID_ARGUMENT,
    "fixture not found",
  );
  return target;
}

export function loadFixture(name) {
  const target = fixturePath(name);
  const raw = fs.readFileSync(target, "utf8");
  assertTool(
    Buffer.byteLength(raw, "utf8") <= MAX_JSON_BYTES,
    ERROR_CODES.INVALID_WORKFLOW,
    "fixture exceeds the document size limit",
  );
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new McpToolError(
      ERROR_CODES.INVALID_WORKFLOW,
      `fixture is not valid JSON: ${error.message}`,
    );
  }
}

export function assertDocumentBound(document) {
  let bytes;
  try {
    bytes = Buffer.byteLength(JSON.stringify(document), "utf8");
  } catch {
    throw new McpToolError(
      ERROR_CODES.INVALID_WORKFLOW,
      "document is not JSON data",
    );
  }
  assertTool(
    bytes <= MAX_JSON_BYTES,
    ERROR_CODES.INVALID_WORKFLOW,
    `workflow document exceeds ${MAX_JSON_BYTES} bytes`,
  );
  return bytes;
}

export function assertRunId(runId) {
  assertTool(
    typeof runId === "string" && RUN_ID.test(runId),
    ERROR_CODES.INVALID_ARGUMENT,
    "runId is not a valid MCP run identifier",
  );
  return runId;
}

export function evidencePath(runId) {
  assertRunId(runId);
  const target = path.join(EVIDENCE_ROOT, `${runId}.json`);
  assertTool(
    isInside(EVIDENCE_ROOT, target),
    ERROR_CODES.PATH_REFUSED,
    "evidence path escaped its directory",
  );
  return target;
}

export function writeEvidence(runId, value) {
  const target = safeCreatePath(EVIDENCE_ROOT, evidencePath(runId));
  const text = `${JSON.stringify(value, null, 2)}\n`;
  assertTool(
    Buffer.byteLength(text, "utf8") <= MAX_EVIDENCE_BYTES,
    ERROR_CODES.HARNESS_FAILED,
    "evidence exceeds the per-run size limit",
  );
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${process.pid}.${crypto.randomBytes(12).toString("hex")}.tmp`,
  );
  let fd = null;
  try {
    fd = fs.openSync(temp, "wx");
    fs.writeFileSync(fd, text, "utf8");
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(temp, target);
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* already closed */
      }
    }
    fs.rmSync(temp, { force: true });
    throw error;
  }
  return target;
}

export function readEvidence(runId) {
  const target = evidencePath(runId);
  assertTool(
    fs.existsSync(target),
    ERROR_CODES.EVIDENCE_NOT_FOUND,
    "no evidence exists for that run ID",
  );
  const stat = fs.statSync(target);
  assertTool(
    stat.isFile() && stat.size <= MAX_EVIDENCE_BYTES,
    ERROR_CODES.EVIDENCE_NOT_FOUND,
    "evidence file is unavailable or too large",
  );
  try {
    return JSON.parse(fs.readFileSync(target, "utf8"));
  } catch (error) {
    throw new McpToolError(
      ERROR_CODES.EVIDENCE_NOT_FOUND,
      `evidence is not valid JSON: ${error.message}`,
    );
  }
}

/**
 * Hash every regular file below a root. Symlinks are never followed. The digest is
 * over sorted `relative-path\0sha256` lines, so file order cannot affect it.
 */
export function hashTree(root) {
  const base = normalize(root);
  assertTool(
    fs.existsSync(base),
    ERROR_CODES.PATH_REFUSED,
    "profile does not exist",
  );
  const realBase = fs.realpathSync.native(base);
  const rows = [];
  let totalBytes = 0;
  let files = 0;

  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      const relative = path.relative(realBase, full).split(path.sep).join("/");
      assertTool(
        !relative.startsWith(".."),
        ERROR_CODES.PATH_REFUSED,
        "profile traversal escaped its root",
      );
      files += 1;
      assertTool(
        files <= MAX_TREE_FILES,
        ERROR_CODES.HARNESS_FAILED,
        "profile contains too many files to hash",
      );
      const stat = fs.statSync(full);
      assertTool(
        stat.size <= MAX_TREE_BYTES,
        ERROR_CODES.HARNESS_FAILED,
        `profile file is too large to hash: ${relative}`,
      );
      totalBytes += stat.size;
      const hash = crypto
        .createHash("sha256")
        .update(fs.readFileSync(full))
        .digest("hex");
      rows.push(`${relative}\0${hash}`);
    }
  };

  walk(realBase);
  rows.sort();
  const digest = crypto
    .createHash("sha256")
    .update(rows.join("\n"))
    .digest("hex");
  return { fileCount: files, totalBytes, digest };
}
