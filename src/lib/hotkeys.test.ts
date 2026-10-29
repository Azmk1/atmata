import { describe, it, expect } from "vitest";
import {
  comboFromEvent,
  hasModifier,
  isModifierOnly,
  normalizeCombo,
} from "./hotkeys";

const base = {
  key: "",
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
};

describe("shortcut capture helpers", () => {
  it("builds a canonical combination in modifier order", () => {
    expect(
      comboFromEvent({ ...base, key: "f6", ctrlKey: true, altKey: true }),
    ).toBe("Ctrl+Alt+F6");
    expect(
      comboFromEvent({
        ...base,
        key: "k",
        metaKey: true,
        shiftKey: true,
        altKey: true,
        ctrlKey: true,
      }),
    ).toBe("Ctrl+Alt+Shift+Meta+K");
  });

  it("ignores modifier-only keydowns", () => {
    expect(
      comboFromEvent({ ...base, key: "Control", ctrlKey: true }),
    ).toBeNull();
    expect(isModifierOnly({ ...base, key: "Shift", shiftKey: true })).toBe(
      true,
    );
  });

  it("maps named keys to the backend's names", () => {
    expect(comboFromEvent({ ...base, key: " ", ctrlKey: true })).toBe(
      "Ctrl+Space",
    );
    expect(comboFromEvent({ ...base, key: "ArrowUp", altKey: true })).toBe(
      "Alt+Up",
    );
  });

  it("returns no shortcut for a key the backend cannot register", () => {
    expect(comboFromEvent({ ...base, key: "F13", ctrlKey: true })).toBeNull();
    expect(comboFromEvent({ ...base, key: "!", ctrlKey: true })).toBeNull();
  });

  it("requires a modifier", () => {
    expect(hasModifier({ ...base, key: "a" })).toBe(false);
    expect(hasModifier({ ...base, key: "a", shiftKey: true })).toBe(true);
  });

  it("normalizes modifier order for conflict checks", () => {
    expect(normalizeCombo("Shift+Ctrl+A")).toBe("ctrl+shift+a");
    expect(normalizeCombo("Ctrl+Shift+A")).toBe("ctrl+shift+a");
    expect(normalizeCombo("  ")).toBe("");
  });
});
