/// Global shortcut text helpers. The backend is the authority (it parses and
/// registers), but the UI needs to build the same shape while recording keys and to
/// spot duplicate assignments before asking the OS.

export interface KeyEventLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

const MODIFIER_KEYS = new Set([
  "Control",
  "Alt",
  "Shift",
  "Meta",
  "OS",
  "AltGraph",
]);

/// True when only modifier keys are held: the shortcut is not finished yet.
export function isModifierOnly(event: KeyEventLike): boolean {
  return MODIFIER_KEYS.has(event.key);
}

/// Builds "Ctrl+Alt+F6" from a key event, or null while only modifiers are down.
/// Returns an empty string for a key the backend cannot register, so the caller can
/// show a clear message instead of saving something that will be refused.
export function comboFromEvent(event: KeyEventLike): string | null {
  if (isModifierOnly(event)) return null;
  const parts: string[] = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (event.metaKey) parts.push("Meta");
  const name = keyName(event.key);
  // An unmappable key cannot be registered, so report it as "no combination"
  // instead of handing the component a shortcut missing its main key.
  if (!name) return null;
  parts.push(name);
  return parts.join("+");
}

/// Allows a shortcut through when at least one modifier is held. Bare letters and
/// numbers would swallow ordinary typing system-wide, so they are refused.
export function hasModifier(event: KeyEventLike): boolean {
  return event.ctrlKey || event.altKey || event.shiftKey || event.metaKey;
}

function keyName(key: string): string {
  if (/^[a-zA-Z0-9]$/.test(key)) return key.toUpperCase();
  if (/^f([1-9]|1[0-2])$/i.test(key)) return key.toUpperCase();
  const named: Record<string, string> = {
    " ": "Space",
    Spacebar: "Space",
    Enter: "Enter",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    Insert: "Insert",
    Home: "Home",
    End: "End",
    PageUp: "PageUp",
    PageDown: "PageDown",
    ArrowUp: "Up",
    ArrowDown: "Down",
    ArrowLeft: "Left",
    ArrowRight: "Right",
    Pause: "Pause",
    Escape: "Escape",
  };
  return named[key] ?? "";
}

/// Canonical form for comparisons: modifiers sorted as Ctrl, Alt, Shift, Meta.
export function normalizeCombo(text: string): string {
  const parts = text
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  const order = ["ctrl", "alt", "shift", "meta"];
  const modifiers = parts
    .slice(0, -1)
    .map((p) => p.toLowerCase())
    .sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...modifiers, parts[parts.length - 1].toLowerCase()].join("+");
}
