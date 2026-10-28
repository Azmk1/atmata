import type { MacroDocument, MacroEvent, MouseButton } from "./types";

// Must match the limits in src-tauri/src/macros/model.rs. The backend rejects these
// again on save and on playback; these constants only make the UI explain them earlier.
export const MAX_EVENTS = 20_000;
export const MAX_EVENT_DELAY_MS = 10 * 60 * 1000;
export const MAX_REPEAT = 1000;
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 8;
export const MAX_START_DELAY_MS = 60_000;
export const MAX_NAME_CHARS = 80;
export const MAX_LABEL_CHARS = 120;
export const MAX_COORDINATE = 1_000_000;

/// Canonical key names the recorder produces and the editor offers.
export const KEY_NAMES = [
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""),
  ..."0123456789".split(""),
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`),
  "Ctrl",
  "Alt",
  "Shift",
  "Meta",
  "Space",
  "Enter",
  "Tab",
  "Escape",
  "Backspace",
  "Delete",
  "Insert",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Up",
  "Down",
  "Left",
  "Right",
  "Pause",
];

const KEY_SET = new Set(KEY_NAMES);

export function isKnownKey(name: string): boolean {
  return KEY_SET.has(name.trim());
}

/// Human-readable event description, matching the Rust `describe` output.
export function describeEvent(event: MacroEvent): string {
  switch (event.type) {
    case "mouseMove":
      return `Move to ${event.x}, ${event.y}`;
    case "mouseDown":
      return `${buttonLabel(event.button)} down`;
    case "mouseUp":
      return `${buttonLabel(event.button)} up`;
    case "keyDown":
      return `${event.key} down`;
    case "keyUp":
      return `${event.key} up`;
  }
}

function buttonLabel(button: MouseButton): string {
  return button === "left" ? "Left" : button === "right" ? "Right" : "Middle";
}

/// Title shown in the timeline: the user's label when set, otherwise the description.
export function eventTitle(event: MacroEvent): string {
  const label = (event.label ?? "").trim();
  return label === "" ? describeEvent(event) : label;
}

/// One-word category used for the row badge.
export function eventKind(event: MacroEvent): string {
  switch (event.type) {
    case "mouseMove":
      return "Move";
    case "mouseDown":
    case "mouseUp":
      return "Mouse";
    case "keyDown":
    case "keyUp":
      return "Key";
  }
}

/// Milliseconds from the start of the macro to each event.
export function eventOffsets(events: MacroEvent[]): number[] {
  let total = 0;
  return events.map((e) => {
    total += e.delayMs;
    return total;
  });
}

export function macroDuration(events: MacroEvent[]): number {
  return events.reduce((sum, e) => sum + e.delayMs, 0);
}

/// `mm:ss.mmm`, or `h:mm:ss` for long macros.
export function formatDuration(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  const mmm = String(millis).padStart(3, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}.${mmm}`;
}

/// State of a press: 1 for a press, -1 for a release, 0 for a move.
function pressDelta(event: MacroEvent): number {
  switch (event.type) {
    case "mouseDown":
    case "keyDown":
      return 1;
    case "mouseUp":
    case "keyUp":
      return -1;
    case "mouseMove":
      return 0;
  }
}

function pressId(event: MacroEvent): string | null {
  switch (event.type) {
    case "mouseDown":
    case "mouseUp":
      return `mouse:${event.button}`;
    case "keyDown":
    case "keyUp":
      return `key:${event.key}`;
    default:
      return null;
  }
}

/**
 * Mirrors the Rust validation so the user sees a problem before pressing Play.
 * Returns the first problem, or null when the macro is playable.
 */
export function validateMacro(doc: MacroDocument): string | null {
  const name = doc.name.trim();
  if (name === "") return "Give the macro a name before saving or playing it.";
  if (name.length > MAX_NAME_CHARS) {
    return `Macro name must be at most ${MAX_NAME_CHARS} characters.`;
  }
  if (doc.events.length === 0) {
    return "This macro has no events yet. Record something or insert an event.";
  }
  if (doc.events.length > MAX_EVENTS) {
    return `This macro has ${doc.events.length} events, more than the ${MAX_EVENTS} supported.`;
  }

  const held = new Set<string>();
  for (let i = 0; i < doc.events.length; i++) {
    const event = doc.events[i];
    const where = `Event ${i + 1}`;
    if (!Number.isInteger(event.delayMs) || event.delayMs < 0) {
      return `${where} needs a whole, non-negative delay.`;
    }
    if (event.delayMs > MAX_EVENT_DELAY_MS) {
      return `${where} waits ${event.delayMs} ms, more than the ${MAX_EVENT_DELAY_MS} ms maximum.`;
    }
    if ((event.label ?? "").length > MAX_LABEL_CHARS) {
      return `${where} has a label longer than ${MAX_LABEL_CHARS} characters.`;
    }
    if (event.type === "mouseMove") {
      if (!Number.isInteger(event.x) || !Number.isInteger(event.y)) {
        return `${where} needs whole-number coordinates.`;
      }
      if (
        Math.abs(event.x) > MAX_COORDINATE ||
        Math.abs(event.y) > MAX_COORDINATE
      ) {
        return `${where} moves to ${event.x}, ${event.y}, outside the supported range.`;
      }
    }
    if (
      (event.type === "keyDown" || event.type === "keyUp") &&
      !isKnownKey(event.key)
    ) {
      return `${where} uses the unknown key "${event.key}".`;
    }
    const id = pressId(event);
    if (id) {
      const delta = pressDelta(event);
      if (delta === 1) {
        if (held.has(id)) {
          return `${where} presses ${id.replace(/^(mouse|key):/, "")} again before releasing it.`;
        }
        held.add(id);
      } else if (held.has(id)) {
        held.delete(id);
      } else {
        return `${where} releases ${id.replace(/^(mouse|key):/, "")} that was never pressed.`;
      }
    }
  }
  if (held.size > 0) {
    const first = [...held][0].replace(/^(mouse|key):/, "");
    return `The macro ends with ${first} still pressed. Add the matching release.`;
  }
  return null;
}

/// Removes only impossible events: a release with no press, a duplicate press, and a
/// press that is never released. Mirrors `macros::validate::repair`.
export function repairLocal(events: MacroEvent[]): MacroEvent[] {
  const kept: MacroEvent[] = [];
  const held: { id: string; index: number }[] = [];

  for (const event of events) {
    const id = pressId(event);
    if (!id) {
      kept.push(event);
      continue;
    }
    if (pressDelta(event) === 1) {
      if (held.some((h) => h.id === id)) continue;
      held.push({ id, index: kept.length });
      kept.push(event);
    } else {
      const pos = held.findIndex((h) => h.id === id);
      if (pos === -1) continue;
      held.splice(pos, 1);
      kept.push(event);
    }
  }

  for (const entry of [...held].sort((a, b) => b.index - a.index)) {
    kept.splice(entry.index, 1);
  }
  return kept;
}

export function withDelay(event: MacroEvent, delayMs: number): MacroEvent {
  return { ...event, delayMs };
}

export function withLabel(event: MacroEvent, label: string): MacroEvent {
  const trimmed = label.trim();
  return { ...event, label: trimmed === "" ? undefined : trimmed };
}

/// Moves one event by `delta` positions, keeping the rest in order.
export function moveEvent(
  events: MacroEvent[],
  index: number,
  delta: number,
): MacroEvent[] {
  const target = index + delta;
  if (
    index < 0 ||
    index >= events.length ||
    target < 0 ||
    target >= events.length
  ) {
    return events;
  }
  const next = [...events];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export function deleteEvent(events: MacroEvent[], index: number): MacroEvent[] {
  return events.filter((_, i) => i !== index);
}

export function insertEvent(
  events: MacroEvent[],
  index: number,
  event: MacroEvent,
): MacroEvent[] {
  const at = Math.max(0, Math.min(index, events.length));
  const next = [...events];
  next.splice(at, 0, event);
  return next;
}

/// A summary of presses and releases, for the editor's status line.
export function describeCounts(events: MacroEvent[]): string {
  const keys = events.filter(
    (e) => e.type === "keyDown" || e.type === "keyUp",
  ).length;
  const clicks = events.filter(
    (e) => e.type === "mouseDown" || e.type === "mouseUp",
  ).length;
  const moves = events.filter((e) => e.type === "mouseMove").length;
  return `${events.length} events · ${keys} key · ${clicks} button · ${moves} moves`;
}
