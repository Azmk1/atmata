// One-use authorization for a real-input acceptance action.
//
// A preflight is evidence, not a permanent grant. This gate binds one successful
// preflight to the exact scenario, target identity and optional intended coordinate,
// expires it quickly, and consumes it before the action runs. It is deliberately a
// small in-memory state machine: there is no path that turns a missing, failed, stale
// or mismatched preflight into permission to inject input.

import { randomUUID } from "node:crypto";

export const DEFAULT_TTL_MS = 15_000;

function requireInteger(value, name) {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} must be an integer`);
  }
  return value;
}

function normalizeTarget(target) {
  if (!target || typeof target !== "object") {
    throw new Error("preflight target identity is missing");
  }
  const hwnd = requireInteger(target.hwnd, "target.hwnd");
  const pid = requireInteger(target.pid, "target.pid");
  if (typeof target.title !== "string" || !target.title.trim()) {
    throw new Error("preflight target title is missing");
  }
  return { hwnd, pid, title: target.title };
}

function normalizeCoordinate(coordinate) {
  if (coordinate == null) return null;
  if (typeof coordinate !== "object") {
    throw new Error("preflight coordinate must be an object or null");
  }
  if (coordinate.mode !== "screen" && coordinate.mode !== "window") {
    throw new Error("preflight coordinate mode must be screen or window");
  }
  return {
    mode: coordinate.mode,
    x: requireInteger(coordinate.x, "coordinate.x"),
    y: requireInteger(coordinate.y, "coordinate.y"),
  };
}

function sameTarget(left, right) {
  return (
    left.hwnd === right.hwnd &&
    left.pid === right.pid &&
    left.title === right.title
  );
}

function sameCoordinate(left, right) {
  if (left === null || right === null) return left === right;
  return left.mode === right.mode && left.x === right.x && left.y === right.y;
}

export function createPreflightGate({
  now = () => Date.now(),
  ttlMs = DEFAULT_TTL_MS,
  nonce = () => randomUUID(),
} = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
    throw new Error("preflight gate TTL must be a positive integer");
  }
  let current = null;

  function authorize({ scenarioId, target, coordinate = null, preflight }) {
    if (!preflight || preflight.passed !== true) {
      throw new Error("a successful preflight is required before real input");
    }
    if (typeof scenarioId !== "string" || !scenarioId.trim()) {
      throw new Error("real-input scenario id is missing");
    }
    const identity = normalizeTarget(target);
    const point = normalizeCoordinate(coordinate);
    const issuedAt = now();
    current = {
      token: nonce(),
      scenarioId,
      target: identity,
      coordinate: point,
      issuedAt,
      expiresAt: issuedAt + ttlMs,
    };
    return Object.freeze({ ...current });
  }

  async function run(
    ticket,
    { scenarioId, target, coordinate = null, action } = {},
  ) {
    if (!current || !ticket || ticket.token !== current.token) {
      throw new Error("preflight ticket is missing, stale, or already used");
    }
    if (now() >= current.expiresAt) {
      current = null;
      throw new Error("preflight ticket has expired");
    }
    if (scenarioId !== current.scenarioId) {
      throw new Error("preflight ticket belongs to a different scenario");
    }
    const identity = normalizeTarget(target);
    if (!sameTarget(identity, current.target)) {
      throw new Error("preflight ticket belongs to a different target");
    }
    const point = normalizeCoordinate(coordinate);
    if (!sameCoordinate(point, current.coordinate)) {
      throw new Error("preflight ticket belongs to a different coordinate");
    }
    if (typeof action !== "function") {
      throw new Error("preflight gate has no action to authorize");
    }

    // Consume before invoking the action. If the action throws, hangs, or is
    // interrupted, it still cannot reuse this preflight.
    const authorized = current;
    current = null;
    return action(authorized);
  }

  return {
    authorize,
    run,
    hasTicket: () => current !== null,
  };
}
