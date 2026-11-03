import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  EVIDENCE_ROOT,
  REAL_PROFILE,
  REPO_ROOT,
  WORK_ROOT,
  assertSyntheticProfile,
  evidencePath,
  fixturePath,
  hashTree,
  isInside,
  readEvidence,
  safeCreatePath,
  writeEvidence,
} from "../src/paths.mjs";
import { makeProfile, removeProfile } from "./helpers.mjs";

test("path confinement accepts descendants and rejects siblings", () => {
  assert.equal(isInside(REPO_ROOT, path.join(REPO_ROOT, "src")), true);
  assert.equal(isInside(REPO_ROOT, path.dirname(REPO_ROOT)), false);
});

test("safeCreatePath refuses traversal outside its root", () => {
  assert.throws(
    () => safeCreatePath(WORK_ROOT, path.join(WORK_ROOT, "..", "escape.txt")),
    /outside the approved directory/,
  );
});

test("a junction cannot redirect a write outside the work root", (t) => {
  const link = path.join(WORK_ROOT, `junction-${crypto.randomUUID()}`);
  fs.mkdirSync(WORK_ROOT, { recursive: true });
  try {
    fs.symlinkSync(REPO_ROOT, link, "junction");
  } catch {
    t.skip("this account cannot create a junction");
    return;
  }
  try {
    assert.throws(
      () => safeCreatePath(WORK_ROOT, path.join(link, "escape.txt")),
      /escaped the approved directory|outside the approved directory/,
    );
  } finally {
    fs.rmdirSync(link);
  }
});

test("synthetic profile validation accepts only disposable roots", () => {
  const profile = makeProfile();
  try {
    assert.doesNotThrow(() => assertSyntheticProfile(profile));
    assert.throws(
      () => assertSyntheticProfile(REAL_PROFILE),
      /not using an approved disposable profile/,
    );
    assert.throws(
      () => assertSyntheticProfile(REPO_ROOT),
      /not using an approved disposable profile/,
    );
  } finally {
    removeProfile(profile);
  }
});

test("fixture names are allowlisted and cannot traverse", () => {
  assert.ok(fixturePath("valid-simple.json").endsWith("valid-simple.json"));
  assert.throws(() => fixturePath("../package.json"), /safe name/);
  assert.throws(() => fixturePath("valid-simple.txt"), /safe name/);
});

test("evidence round-trips by run id and rejects path-like ids", () => {
  const id = `run-test-${crypto.randomUUID().slice(0, 8)}`;
  const target = evidencePath(id);
  try {
    writeEvidence(id, { runId: id, passed: true });
    assert.deepEqual(readEvidence(id), { runId: id, passed: true });
    assert.equal(
      fs.readdirSync(EVIDENCE_ROOT).some((name) => name.endsWith(".tmp")),
      false,
      "atomic evidence write left a temporary file",
    );
  } finally {
    fs.rmSync(target, { force: true });
    fs.rmSync(path.join(EVIDENCE_ROOT, `${id}.json`), { force: true });
  }
  assert.throws(() => evidencePath("../../escape"), /valid MCP run identifier/);
});

test("hashTree is deterministic and detects a changed file", () => {
  const profile = makeProfile();
  try {
    const first = hashTree(profile);
    const second = hashTree(profile);
    assert.equal(first.digest, second.digest);
    fs.appendFileSync(path.join(profile, "settings.json"), "\n");
    const changed = hashTree(profile);
    assert.notEqual(first.digest, changed.digest);
  } finally {
    removeProfile(profile);
  }
});
