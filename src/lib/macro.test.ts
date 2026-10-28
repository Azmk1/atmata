import { describe, it, expect } from "vitest";
import {
  MAX_EVENT_DELAY_MS,
  deleteEvent,
  describeCounts,
  eventOffsets,
  formatDuration,
  insertEvent,
  isKnownKey,
  macroDuration,
  moveEvent,
  repairLocal,
  validateMacro,
  withLabel,
} from "./macro";
import type { MacroDocument, MacroEvent } from "./types";

function doc(events: MacroEvent[], name = "Test"): MacroDocument {
  return {
    schemaVersion: 1,
    id: "m-1-abc",
    name,
    createdAt: "",
    modifiedAt: "",
    events,
  };
}

const keyDown = (key: string, delayMs = 0): MacroEvent => ({
  delayMs,
  type: "keyDown",
  key,
});
const keyUp = (key: string, delayMs = 0): MacroEvent => ({
  delayMs,
  type: "keyUp",
  key,
});

describe("validateMacro", () => {
  it("accepts a balanced key sequence", () => {
    expect(
      validateMacro(
        doc([keyDown("Ctrl"), keyDown("A"), keyUp("A"), keyUp("Ctrl")]),
      ),
    ).toBeNull();
  });

  it("rejects a release with no press", () => {
    expect(validateMacro(doc([keyUp("A")]))).toMatch(/never pressed/);
  });

  it("rejects a double press of the same key", () => {
    expect(
      validateMacro(doc([keyDown("A"), keyDown("A"), keyUp("A")])),
    ).toMatch(/again before releasing/);
  });

  it("rejects a macro that ends with a key held", () => {
    expect(validateMacro(doc([keyDown("Shift")]))).toMatch(/still pressed/);
  });

  it("rejects unknown keys and bad delays", () => {
    expect(validateMacro(doc([keyDown("Banana"), keyUp("Banana")]))).toMatch(
      /unknown key/,
    );
    expect(
      validateMacro(
        doc([
          { delayMs: MAX_EVENT_DELAY_MS + 1, type: "mouseMove", x: 0, y: 0 },
        ]),
      ),
    ).toMatch(/waits/);
    expect(
      validateMacro(
        doc([{ delayMs: Number.NaN, type: "mouseMove", x: 0, y: 0 }]),
      ),
    ).toMatch(/whole/);
  });

  it("rejects an empty macro and an empty name", () => {
    expect(validateMacro(doc([]))).toMatch(/no events/);
    expect(validateMacro(doc([keyDown("A"), keyUp("A")], "  "))).toMatch(
      /name/,
    );
  });

  it("accepts mouse presses and moves", () => {
    expect(
      validateMacro(
        doc([
          { delayMs: 0, type: "mouseMove", x: 10, y: 20 },
          { delayMs: 5, type: "mouseDown", button: "right" },
          { delayMs: 5, type: "mouseUp", button: "right" },
        ]),
      ),
    ).toBeNull();
  });
});

describe("repairLocal", () => {
  it("removes a stray release", () => {
    const events = [keyUp("A"), keyDown("A"), keyUp("A")];
    expect(repairLocal(events)).toEqual([keyDown("A"), keyUp("A")]);
  });

  it("removes a duplicate press", () => {
    expect(repairLocal([keyDown("A"), keyDown("A"), keyUp("A")])).toEqual([
      keyDown("A"),
      keyUp("A"),
    ]);
  });

  it("removes a press that is never released", () => {
    const events = [keyDown("A"), keyUp("A"), keyDown("Shift")];
    expect(repairLocal(events)).toEqual([keyDown("A"), keyUp("A")]);
  });

  it("leaves a valid sequence untouched", () => {
    const events = [
      keyDown("Ctrl"),
      { delayMs: 0, type: "mouseDown" as const, button: "left" as const },
      { delayMs: 0, type: "mouseUp" as const, button: "left" as const },
      keyUp("Ctrl"),
    ];
    expect(repairLocal(events)).toEqual(events);
  });
});

describe("timing helpers", () => {
  it("offsets are the running sum of delays", () => {
    const events = [
      { delayMs: 0, type: "mouseMove" as const, x: 0, y: 0 },
      { delayMs: 120, type: "keyDown" as const, key: "A" },
      { delayMs: 80, type: "keyUp" as const, key: "A" },
    ];
    expect(eventOffsets(events)).toEqual([0, 120, 200]);
    expect(macroDuration(events)).toBe(200);
  });

  it("formats durations for the timer and timeline", () => {
    expect(formatDuration(0)).toBe("00:00.000");
    expect(formatDuration(3_400)).toBe("00:03.400");
    expect(formatDuration(65_500)).toBe("01:05.500");
    expect(formatDuration(3_725_000)).toBe("1:02:05");
  });

  it("counts each kind of event", () => {
    const events = [
      { delayMs: 0, type: "mouseMove" as const, x: 0, y: 0 },
      keyDown("A"),
      keyUp("A"),
      { delayMs: 0, type: "mouseDown" as const, button: "left" as const },
    ];
    expect(describeCounts(events)).toBe(
      "4 events · 2 key · 1 button · 1 moves",
    );
  });
});

describe("editing helpers", () => {
  const events = [keyDown("A"), keyDown("B"), keyUp("A"), keyUp("B")];

  it("moves an event without losing or duplicating any", () => {
    const moved = moveEvent(events, 0, 1);
    expect(moved.map((e) => ("key" in e ? e.key : ""))).toEqual([
      "B",
      "A",
      "A",
      "B",
    ]);
    expect(moved).toHaveLength(4);
  });

  it("ignores moves outside the list", () => {
    expect(moveEvent(events, 0, -1)).toBe(events);
    expect(moveEvent(events, 3, 1)).toBe(events);
  });

  it("deletes and inserts at a position", () => {
    expect(deleteEvent(events, 1)).toHaveLength(3);
    const inserted = insertEvent(events, 1, keyDown("C"));
    expect(inserted[1]).toEqual(keyDown("C"));
    expect(inserted).toHaveLength(5);
    // Clamps out-of-range positions instead of throwing.
    expect(insertEvent(events, 99, keyDown("Z"))).toHaveLength(5);
  });

  it("trims labels and drops empty ones", () => {
    expect(withLabel(keyDown("A"), "  Open menu ").label).toBe("Open menu");
    expect(withLabel(keyDown("A"), "   ").label).toBeUndefined();
  });

  it("knows the supported key vocabulary", () => {
    expect(isKnownKey("F24")).toBe(true);
    expect(isKnownKey("Ctrl")).toBe(true);
    expect(isKnownKey("F25")).toBe(false);
    expect(isKnownKey("Ctrl+S")).toBe(false);
  });
});
