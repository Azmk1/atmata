import { useEffect, useRef, useState } from "react";
import { Keyboard } from "lucide-react";
import { comboFromEvent, hasModifier, isModifierOnly } from "../lib/hotkeys";

interface Props {
  label: string;
  value: string;
  disabled?: boolean;
  /// Called with the captured combination, or "" when cleared.
  onChange: (value: string) => void;
}

/// Keyboard-driven shortcut recorder. Clicking (or pressing Enter on) the button starts
/// capturing; the next combination with at least one modifier is shown and handed to the
/// parent. Nothing is saved until the page's Save button is used.
export function ShortcutInput({ label, value, disabled, onChange }: Props) {
  const [capturing, setCapturing] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (capturing) buttonRef.current?.focus();
  }, [capturing]);

  const stop = () => {
    setCapturing(false);
    setHint(null);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!capturing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      stop();
      return;
    }
    if (
      (event.key === "Backspace" || event.key === "Delete") &&
      !hasModifier(event)
    ) {
      onChange("");
      stop();
      return;
    }
    if (isModifierOnly(event)) {
      setHint("Keep holding the modifiers, then press another key.");
      return;
    }
    if (!hasModifier(event)) {
      setHint(
        "Include Ctrl, Alt, Shift or Win so ordinary typing is not blocked.",
      );
      return;
    }
    const combo = comboFromEvent(event);
    if (!combo) {
      setHint("That key cannot be used. Try a letter, a number or F1–F12.");
      return;
    }
    onChange(combo);
    setCapturing(false);
    setHint(null);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="hud-field-label">{label}</span>
      <div className="flex items-center gap-2">
        <button
          ref={buttonRef}
          type="button"
          aria-label={`${label}: record shortcut`}
          aria-pressed={capturing}
          disabled={disabled}
          onClick={() => {
            setCapturing(true);
            setHint(null);
          }}
          onBlur={stop}
          onKeyDown={onKeyDown}
          className={[
            "hud-button hud-button--outline min-w-56 justify-between gap-3 px-3 py-2 font-mono text-left text-sm font-normal",
            capturing ? "border-arcane bg-arcane/10 text-arcane" : "",
          ].join(" ")}
        >
          <span className="truncate font-mono">
            {capturing ? "Press shortcut…" : value || "Not assigned"}
          </span>
          <Keyboard
            size={14}
            aria-hidden="true"
            className="shrink-0 opacity-60"
          />
        </button>
        {value && !disabled && (
          <button
            type="button"
            onClick={() => onChange("")}
            className="hud-button hud-button--ghost hud-button--sm"
            aria-label={`Clear ${label}`}
          >
            Clear
          </button>
        )}
      </div>
      {capturing && (
        <span className="text-xs text-arcane">
          Press the combination now. Escape cancels, Backspace clears.
        </span>
      )}
      {hint && (
        <span role="alert" className="text-xs text-warn">
          {hint}
        </span>
      )}
    </div>
  );
}
