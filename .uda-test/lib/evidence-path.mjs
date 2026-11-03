// Screenshot output confinement for the diagnostic CDP transport.
//
// Screenshots are evidence, not arbitrary files. Resolve every requested output below
// the harness evidence directory, reject traversal and existing symlinks, and create
// missing parents only after their nearest existing ancestor is proven inside the root.

import fs from "node:fs";
import path from "node:path";

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== ".." &&
      !path.isAbsolute(relative))
  );
}

function nearestExistingAncestor(target) {
  let current = path.dirname(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return current;
}

export function resolveEvidenceOutput(root, requested) {
  if (typeof requested !== "string" || requested.trim() === "") {
    throw new Error("shot needs an output path");
  }
  const base = path.resolve(root);
  fs.mkdirSync(base, { recursive: true });
  if (fs.lstatSync(base).isSymbolicLink()) {
    throw new Error("evidence directory is a symbolic link");
  }
  const realBase = fs.realpathSync.native(base);
  const target = path.isAbsolute(requested)
    ? path.resolve(requested)
    : path.resolve(realBase, requested);
  if (!isInside(realBase, target) || target === realBase) {
    throw new Error("screenshot path is outside the evidence directory");
  }

  const ancestor = nearestExistingAncestor(target);
  const realAncestor = fs.realpathSync.native(ancestor);
  if (!isInside(realBase, realAncestor)) {
    throw new Error("screenshot parent escapes the evidence directory");
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const realParent = fs.realpathSync.native(path.dirname(target));
  if (!isInside(realBase, realParent)) {
    throw new Error("screenshot parent escapes the evidence directory");
  }

  try {
    fs.lstatSync(target);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return target;
  }
  throw new Error("refusing to overwrite an existing evidence file");
}
