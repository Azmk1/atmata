import { Keyboard } from "lucide-react";
import type { AppSettings } from "../lib/types";

type ShortcutKey =
  | "startAutoClickerShortcut"
  | "stopAutoClickerShortcut"
  | "toggleAutoClickerShortcut"
  | "startKeyPresserShortcut"
  | "stopKeyPresserShortcut"
  | "toggleKeyPresserShortcut"
  | "startPlaybackShortcut"
  | "stopPlaybackShortcut"
  | "togglePlaybackShortcut"
  | "startWorkflowShortcut"
  | "stopWorkflowShortcut"
  | "toggleWorkflowShortcut"
  | "toggleRecordingShortcut";

interface Props {
  settings: AppSettings;
  start?: ShortcutKey;
  stop?: ShortcutKey;
  toggle?: ShortcutKey;
}

/// The global shortcuts assigned to one tool, shown next to its own controls.
/// Nothing is rendered while every action is unassigned.
export function ShortcutHints({ settings, start, stop, toggle }: Props) {
  const rows = [
    { label: "Start", value: start ? settings[start] : "" },
    { label: "Stop", value: stop ? settings[stop] : "" },
    { label: "Toggle", value: toggle ? settings[toggle] : "" },
  ].filter((row) => row.value.trim() !== "");
  if (rows.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-2 text-xs text-muted"
      aria-label="Global shortcuts"
    >
      <Keyboard size={14} aria-hidden="true" className="text-arcane" />
      {rows.map(({ label, value }) => (
        <span
          key={label}
          className="inline-flex items-center gap-1.5 rounded-md border border-primary/25 bg-bg/60 px-2 py-1"
        >
          <span>{label}</span>
          <kbd className="font-mono text-text">{value}</kbd>
        </span>
      ))}
    </div>
  );
}
