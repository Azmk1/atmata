import { Trash2 } from "lucide-react";
import type {
  MacroSummary,
  WorkflowNodeKind,
  WorkflowNodeType,
} from "../../lib/types";
import {
  MAX_CLICK_COUNT,
  MAX_CLICK_INTERVAL_MS,
  MAX_COORDINATE,
  MAX_KEY_COUNT,
  MAX_KEY_HOLD_MS,
  MAX_KEY_INTERVAL_MS,
  MAX_NODE_DELAY_MS,
  MAX_REPEAT,
  MAX_SPEED,
  MIN_SPEED,
  NODE_LABELS,
  type EditorNode,
} from "../../lib/workflow";

interface Props {
  node: EditorNode | null;
  macros: MacroSummary[];
  disabled: boolean;
  onChange: (kind: WorkflowNodeKind) => void;
  onLabel: (label: string) => void;
  onDelete: () => void;
}

/// Edits the selected node. Every change goes straight into editor state; nothing is
/// sent to the backend until Save or Run.
export function WorkflowInspector({
  node,
  macros,
  disabled,
  onChange,
  onLabel,
  onDelete,
}: Props) {
  if (!node) {
    return (
      <section
        className="system-panel flex flex-col gap-2 p-5"
        aria-label="Node inspector"
      >
        <h3 className="font-semibold">Node inspector</h3>
        <p className="text-sm text-muted" data-testid="wf-inspector-empty">
          Select a node on the canvas to edit it. Add nodes with the palette
          above the canvas.
        </p>
      </section>
    );
  }

  const kind = node.kind;
  const type: WorkflowNodeType = kind.type;

  return (
    <section
      className="system-panel flex flex-col gap-4 p-5"
      aria-label="Node inspector"
      data-testid="wf-inspector"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="hud-label">{NODE_LABELS[type]}</p>
          <h3 className="mt-1 font-semibold" data-testid="wf-inspector-title">
            {type === "start" || type === "end"
              ? NODE_LABELS[type]
              : NODE_LABELS[type]}
          </h3>
        </div>
        <button
          type="button"
          onClick={onDelete}
          disabled={disabled}
          data-testid="wf-node-delete"
          aria-label={`Delete ${NODE_LABELS[type]} node`}
          className="focus-ring rounded p-1.5 text-danger hover:bg-danger/10 disabled:opacity-40"
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>
      </div>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Label (optional)</span>
        <input
          value={node.label}
          disabled={disabled}
          maxLength={120}
          placeholder={NODE_LABELS[type]}
          onChange={(e) => onLabel(e.target.value)}
          data-testid="wf-node-label"
          className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
        />
        <span className="text-xs text-muted">
          Shown on the canvas instead of the generated description.
        </span>
      </label>

      {kind.type === "mouseClick" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Button</span>
            <select
              value={kind.button}
              disabled={disabled}
              onChange={(e) =>
                onChange({
                  ...kind,
                  button: e.target.value as "left" | "right" | "middle",
                })
              }
              data-testid="wf-field-button"
              className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
            >
              <option value="left">Left</option>
              <option value="right">Right</option>
              <option value="middle">Middle</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="X (physical px)"
              testId="wf-field-x"
              value={kind.x}
              min={-MAX_COORDINATE}
              max={MAX_COORDINATE}
              disabled={disabled}
              onChange={(x) => onChange({ ...kind, x })}
            />
            <NumberField
              label="Y (physical px)"
              testId="wf-field-y"
              value={kind.y}
              min={-MAX_COORDINATE}
              max={MAX_COORDINATE}
              disabled={disabled}
              onChange={(y) => onChange({ ...kind, y })}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Clicks"
              testId="wf-field-count"
              value={kind.count}
              min={1}
              max={MAX_CLICK_COUNT}
              disabled={disabled}
              onChange={(count) => onChange({ ...kind, count })}
            />
            <NumberField
              label="Interval (ms)"
              testId="wf-field-interval"
              value={kind.intervalMs}
              min={0}
              max={MAX_CLICK_INTERVAL_MS}
              disabled={disabled}
              onChange={(intervalMs) => onChange({ ...kind, intervalMs })}
            />
          </div>
          <p className="text-xs text-muted">
            Fixed physical-screen coordinates. If a window moves, the click
            lands on whatever is at that point.
          </p>
        </>
      )}

      {kind.type === "keyPress" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Key or combination</span>
            <input
              value={kind.combo}
              disabled={disabled}
              placeholder="Ctrl+Shift+H"
              onChange={(e) => onChange({ ...kind, combo: e.target.value })}
              data-testid="wf-field-combo"
              className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
            />
            <span className="text-xs text-muted">
              Examples: E, F5, Space, Ctrl+Shift+S. Modifiers press first and
              release in reverse.
            </span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Hold (ms)"
              testId="wf-field-hold"
              value={kind.holdMs}
              min={0}
              max={MAX_KEY_HOLD_MS}
              disabled={disabled}
              onChange={(holdMs) => onChange({ ...kind, holdMs })}
            />
            <NumberField
              label="Repeats"
              testId="wf-field-count"
              value={kind.count}
              min={1}
              max={MAX_KEY_COUNT}
              disabled={disabled}
              onChange={(count) => onChange({ ...kind, count })}
            />
          </div>
          <NumberField
            label="Interval (ms)"
            testId="wf-field-interval"
            value={kind.intervalMs}
            min={0}
            max={MAX_KEY_INTERVAL_MS}
            disabled={disabled}
            onChange={(intervalMs) => onChange({ ...kind, intervalMs })}
          />
        </>
      )}

      {kind.type === "delay" && (
        <NumberField
          label="Wait (ms)"
          testId="wf-field-duration"
          value={kind.durationMs}
          min={0}
          max={MAX_NODE_DELAY_MS}
          step={50}
          disabled={disabled}
          onChange={(durationMs) => onChange({ ...kind, durationMs })}
        />
      )}

      {kind.type === "runMacro" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Saved macro</span>
            <select
              value={kind.macroId}
              disabled={disabled}
              onChange={(e) => onChange({ ...kind, macroId: e.target.value })}
              data-testid="wf-field-macro"
              className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm disabled:opacity-50"
            >
              <option value="">Choose a macro…</option>
              {macros.map((macro) => (
                <option key={macro.id} value={macro.id}>
                  {macro.name} (#{macro.id.slice(-6)})
                </option>
              ))}
              {kind.macroId !== "" &&
                !macros.some((macro) => macro.id === kind.macroId) && (
                  <option value={kind.macroId}>
                    Missing macro (#{kind.macroId.slice(-6)})
                  </option>
                )}
            </select>
            {kind.macroId !== "" &&
              !macros.some((macro) => macro.id === kind.macroId) && (
                <span
                  className="text-xs text-danger"
                  data-testid="wf-macro-missing"
                >
                  This macro is no longer saved. Record it again or choose
                  another.
                </span>
              )}
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Repeats"
              testId="wf-field-repeat"
              value={kind.repeatCount}
              min={1}
              max={MAX_REPEAT}
              disabled={disabled}
              onChange={(repeatCount) => onChange({ ...kind, repeatCount })}
            />
            <NumberField
              label="Speed (×)"
              testId="wf-field-speed"
              value={kind.speed}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={0.1}
              disabled={disabled}
              onChange={(speed) => onChange({ ...kind, speed })}
            />
          </div>
          <p className="text-xs text-muted">
            Uses the macro playback engine. Playback holds no extra lease: the
            workflow owns input for the whole run.
          </p>
        </>
      )}

      {(kind.type === "start" || kind.type === "end") && (
        <p className="text-sm text-muted">
          {kind.type === "start"
            ? "Entry point. It has no settings; connect it to the first action."
            : "Exit point. A workflow needs exactly one of each."}
        </p>
      )}

      <p className="text-[0.7rem] text-muted" title="Node id">
        id {node.id} · x {Math.round(node.position.x)} · y{" "}
        {Math.round(node.position.y)}
      </p>
    </section>
  );
}

function NumberField({
  label,
  testId,
  value,
  min,
  max,
  step = 1,
  disabled,
  onChange,
}: {
  label: string;
  testId: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <input
        type="number"
        aria-label={label}
        data-testid={testId}
        value={Number.isFinite(value) ? value : ""}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onChange={(e) =>
          onChange(e.target.value === "" ? 0 : Number(e.target.value))
        }
        className="focus-ring rounded-md border border-primary/30 bg-bg px-3 py-2 text-sm tabular-nums disabled:opacity-50"
      />
    </label>
  );
}
