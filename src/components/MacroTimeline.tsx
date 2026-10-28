import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { MacroEvent, MouseButton } from "../lib/types";
import {
  KEY_NAMES,
  deleteEvent,
  describeCounts,
  eventKind,
  eventOffsets,
  formatDuration,
  insertEvent,
  moveEvent,
  withDelay,
  withLabel,
} from "../lib/macro";

/// Fixed row height, so the visible window can be computed from scroll position
/// without measuring anything. Only the rows in view are mounted.
const ROW_HEIGHT = 44;
const VIEWPORT_HEIGHT = 420;
/// Extra rows above and below the viewport, so scrolling does not flash blank space.
const OVERSCAN = 6;

type Palette = "keyDown" | "keyUp" | "mouseDown" | "mouseUp" | "mouseMove";

interface Props {
  events: MacroEvent[];
  /// True while recording, playing, or when there is no draft.
  disabled: boolean;
  selected: number | null;
  onSelect: (index: number | null) => void;
  onChange: (events: MacroEvent[]) => void;
}

export function MacroTimeline({
  events,
  disabled,
  selected,
  onSelect,
  onChange,
}: Props) {
  const [scrollTop, setScrollTop] = useState(0);
  const [palette, setPalette] = useState<Palette>("keyDown");
  const [key, setKey] = useState("A");
  const [button, setButton] = useState<MouseButton>("left");
  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [delay, setDelay] = useState(0);

  const offsets = eventOffsets(events);
  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const count = Math.ceil(VIEWPORT_HEIGHT / ROW_HEIGHT) + OVERSCAN * 2;
  const last = Math.min(events.length, first + count);

  const insertAt = selected === null ? events.length : selected + 1;

  const addEvent = () => {
    const base = { delayMs: Number.isNaN(delay) ? 0 : delay, label: undefined };
    let event: MacroEvent;
    switch (palette) {
      case "mouseMove":
        event = { ...base, type: "mouseMove", x, y };
        break;
      case "mouseDown":
        event = { ...base, type: "mouseDown", button };
        break;
      case "mouseUp":
        event = { ...base, type: "mouseUp", button };
        break;
      case "keyDown":
        event = { ...base, type: "keyDown", key };
        break;
      case "keyUp":
        event = { ...base, type: "keyUp", key };
        break;
    }
    onChange(insertEvent(events, insertAt, event));
    onSelect(Math.min(insertAt, events.length));
  };

  return (
    <section
      className="system-panel flex flex-col gap-3 p-5"
      aria-label="Macro timeline"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="font-semibold">Timeline</h3>
          <p className="mt-1 text-xs text-muted" data-testid="macro-counts">
            {describeCounts(events)}
          </p>
        </div>
        <p className="text-xs text-muted">
          {events.length === 0
            ? "Record something, or insert an event below."
            : `Total ${formatDuration(offsets[offsets.length - 1] ?? 0)}`}
        </p>
      </div>

      <div
        className="scrollbar-thin overflow-auto rounded-md border border-primary/20 bg-bg/40"
        style={{ height: VIEWPORT_HEIGHT }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <div
          className="relative"
          style={{ height: Math.max(events.length * ROW_HEIGHT, 88) }}
          data-testid="macro-timeline"
        >
          {events.length === 0 && (
            <p className="p-6 text-center text-sm text-muted">No events yet.</p>
          )}
          {events.slice(first, last).map((event, offset) => {
            const index = first + offset;
            return (
              <EventRow
                key={index}
                index={index}
                event={event}
                offsetMs={offsets[index] ?? 0}
                disabled={disabled}
                selected={selected === index}
                onSelect={() => onSelect(index)}
                onChange={(next) =>
                  onChange(events.map((e, i) => (i === index ? next : e)))
                }
                onDelete={() => {
                  onChange(deleteEvent(events, index));
                  onSelect(null);
                }}
                onMove={(delta) => {
                  onChange(moveEvent(events, index, delta));
                  onSelect(
                    Math.max(0, Math.min(events.length - 1, index + delta)),
                  );
                }}
              />
            );
          })}
        </div>
      </div>

      <fieldset
        className="flex flex-wrap items-end gap-3 rounded-md border border-primary/15 p-3"
        disabled={disabled}
      >
        <legend className="hud-label px-1">Insert event</legend>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Type
          <select
            aria-label="Event type"
            data-testid="macro-insert-type"
            value={palette}
            onChange={(e) => setPalette(e.target.value as Palette)}
            className="focus-ring rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-sm text-text"
          >
            <option value="keyDown">Key down</option>
            <option value="keyUp">Key up</option>
            <option value="mouseDown">Mouse down</option>
            <option value="mouseUp">Mouse up</option>
            <option value="mouseMove">Mouse move</option>
          </select>
        </label>

        {(palette === "keyDown" || palette === "keyUp") && (
          <label className="flex flex-col gap-1 text-xs text-muted">
            Key
            <select
              aria-label="Key"
              data-testid="macro-insert-key"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              className="focus-ring rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-sm text-text"
            >
              {KEY_NAMES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}

        {(palette === "mouseDown" || palette === "mouseUp") && (
          <label className="flex flex-col gap-1 text-xs text-muted">
            Button
            <select
              aria-label="Mouse button"
              data-testid="macro-insert-button"
              value={button}
              onChange={(e) => setButton(e.target.value as MouseButton)}
              className="focus-ring rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-sm text-text"
            >
              <option value="left">Left</option>
              <option value="right">Right</option>
              <option value="middle">Middle</option>
            </select>
          </label>
        )}

        {palette === "mouseMove" && (
          <>
            <SmallNumber
              label="X"
              testId="macro-insert-x"
              value={x}
              onChange={setX}
            />
            <SmallNumber
              label="Y"
              testId="macro-insert-y"
              value={y}
              onChange={setY}
            />
          </>
        )}

        <SmallNumber
          label="Delay (ms)"
          testId="macro-insert-delay"
          value={delay}
          onChange={setDelay}
        />

        <button
          type="button"
          onClick={addEvent}
          data-testid="macro-insert"
          className="focus-ring inline-flex items-center gap-2 rounded-lg border border-arcane/50 px-3 py-1.5 text-sm text-arcane hover:bg-arcane/10"
        >
          <Plus size={14} aria-hidden="true" />
          {selected === null ? "Add at end" : `Insert after ${selected + 1}`}
        </button>
      </fieldset>
    </section>
  );
}

function EventRow({
  index,
  event,
  offsetMs,
  disabled,
  selected,
  onSelect,
  onChange,
  onDelete,
  onMove,
}: {
  index: number;
  event: MacroEvent;
  offsetMs: number;
  disabled: boolean;
  selected: boolean;
  onSelect: () => void;
  onChange: (event: MacroEvent) => void;
  onDelete: () => void;
  onMove: (delta: number) => void;
}) {
  return (
    <div
      role="listitem"
      aria-posinset={index + 1}
      aria-setsize={-1}
      onClick={onSelect}
      data-testid={`macro-row-${index}`}
      data-selected={selected ? "true" : "false"}
      className={`absolute inset-x-0 flex items-center gap-2 border-b border-primary/10 px-3 text-sm ${
        selected ? "bg-primary/10" : "hover:bg-primary/5"
      }`}
      style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
    >
      <span className="w-8 shrink-0 text-right font-mono text-xs text-muted">
        {index + 1}
      </span>
      <span className="w-14 shrink-0 rounded-full border border-arcane/40 px-2 py-0.5 text-center text-[10px] uppercase tracking-wider text-arcane">
        {eventKind(event)}
      </span>
      <input
        aria-label={`Label for event ${index + 1}`}
        data-testid={`macro-label-${index}`}
        value={event.label ?? ""}
        placeholder={describePlaceholder(event)}
        disabled={disabled}
        onChange={(e) => onChange(withLabel(event, e.target.value))}
        className="focus-ring min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-1 hover:border-primary/20 focus:border-primary/40"
      />
      <span className="w-16 shrink-0 text-right font-mono text-[11px] text-muted">
        {formatDuration(offsetMs)}
      </span>
      <input
        type="number"
        step={1}
        min={0}
        aria-label={`Delay before event ${index + 1} in milliseconds`}
        data-testid={`macro-delay-${index}`}
        value={Number.isNaN(event.delayMs) ? "" : event.delayMs}
        disabled={disabled}
        onChange={(e) =>
          onChange(
            withDelay(
              event,
              e.target.value === "" ? Number.NaN : Number(e.target.value),
            ),
          )
        }
        className="focus-ring w-20 shrink-0 rounded border border-primary/30 bg-bg px-2 py-1 text-right font-mono text-xs tabular-nums disabled:opacity-50"
      />
      <div className="flex shrink-0 items-center">
        <IconButton
          label={`Move event ${index + 1} up`}
          testId={`macro-up-${index}`}
          disabled={disabled || index === 0}
          onClick={() => onMove(-1)}
        >
          <ArrowUp size={13} aria-hidden="true" />
        </IconButton>
        <IconButton
          label={`Move event ${index + 1} down`}
          testId={`macro-down-${index}`}
          disabled={disabled}
          onClick={() => onMove(1)}
        >
          <ArrowDown size={13} aria-hidden="true" />
        </IconButton>
        <IconButton
          label={`Delete event ${index + 1}`}
          testId={`macro-delete-${index}`}
          disabled={disabled}
          danger
          onClick={onDelete}
        >
          <Trash2 size={13} aria-hidden="true" />
        </IconButton>
      </div>
    </div>
  );
}

function describePlaceholder(event: MacroEvent): string {
  switch (event.type) {
    case "mouseMove":
      return `Move to ${event.x}, ${event.y}`;
    case "mouseDown":
      return `${event.button} down`;
    case "mouseUp":
      return `${event.button} up`;
    case "keyDown":
      return `${event.key} down`;
    case "keyUp":
      return `${event.key} up`;
  }
}

function IconButton({
  label,
  testId,
  disabled,
  danger,
  onClick,
  children,
}: {
  label: string;
  testId: string;
  disabled: boolean;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid={testId}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`focus-ring rounded p-1.5 disabled:opacity-30 ${
        danger ? "text-danger hover:bg-danger/10" : "text-muted hover:text-text"
      }`}
    >
      {children}
    </button>
  );
}

function SmallNumber({
  label,
  testId,
  value,
  onChange,
}: {
  label: string;
  testId: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <input
        type="number"
        step={1}
        aria-label={label}
        data-testid={testId}
        value={Number.isNaN(value) ? "" : value}
        onChange={(e) =>
          onChange(e.target.value === "" ? Number.NaN : Number(e.target.value))
        }
        className="focus-ring w-24 rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-sm tabular-nums"
      />
    </label>
  );
}
