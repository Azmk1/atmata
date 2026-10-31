import { Trash2 } from "lucide-react";
import { PanelHeader } from "../hud";
import type {
  MacroSummary,
  WorkflowComparison,
  WorkflowCondition,
  WorkflowEdge,
  WorkflowNodeKind,
  WorkflowNodeType,
  WorkflowOperand,
  WorkflowProblem,
  WorkflowVariable,
  WorkflowVariableType,
  WorkflowVariableValue,
} from "../../lib/types";
import {
  COMPARISON_OPTIONS,
  defaultValue,
  isBooleanComparison,
  MAX_CLICK_COUNT,
  MAX_CLICK_INTERVAL_MS,
  MAX_COORDINATE,
  MAX_KEY_COUNT,
  MAX_KEY_HOLD_MS,
  MAX_KEY_INTERVAL_MS,
  MAX_LOOP_COUNT,
  MAX_LOOP_ITERATIONS,
  MAX_NODE_DELAY_MS,
  MAX_REPEAT,
  MAX_SPEED,
  MAX_STRING_VALUE_CHARS,
  MIN_SPEED,
  NODE_LABELS,
  type EditorNode,
} from "../../lib/workflow";

interface Props {
  node: EditorNode | null;
  macros: MacroSummary[];
  variables: WorkflowVariable[];
  edges: WorkflowEdge[];
  problem: WorkflowProblem | null;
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
  variables,
  edges,
  problem,
  disabled,
  onChange,
  onLabel,
  onDelete,
}: Props) {
  if (!node) {
    return (
      <section
        className="system-panel flex flex-col gap-2 p-4"
        aria-label="Node inspector"
      >
        <PanelHeader label="Node inspector" chip="INS" />
        <p
          className="hud-subpanel text-sm text-muted"
          data-testid="wf-inspector-empty"
        >
          Select a node on the canvas to edit it. Add nodes with the palette
          above the canvas.
        </p>
      </section>
    );
  }

  const kind = node.kind;
  const type: WorkflowNodeType = kind.type;
  const numberVariables = variables.filter(
    (variable) => variable.kind === "number",
  );
  const outgoing = edges.filter((edge) => edge.source === node.id);
  const incoming = edges.filter((edge) => edge.target === node.id);
  const warnings: string[] = [];
  if (kind.type === "condition") {
    if (!outgoing.some((edge) => (edge.sourcePort ?? "next") === "true"))
      warnings.push("The True output is not connected yet.");
    if (!outgoing.some((edge) => (edge.sourcePort ?? "next") === "false"))
      warnings.push("The False output is not connected yet.");
  }
  if (kind.type === "loop") {
    if (!outgoing.some((edge) => (edge.sourcePort ?? "next") === "body"))
      warnings.push("The Body output is not connected yet.");
    if (!outgoing.some((edge) => (edge.sourcePort ?? "next") === "exit"))
      warnings.push("The Exit output is not connected yet.");
    if (!incoming.some((edge) => (edge.targetPort ?? "next") === "body"))
      warnings.push("No body path returns to this Loop yet.");
    if (
      kind.mode.type === "count" &&
      (!Number.isInteger(kind.mode.count) ||
        kind.mode.count < 0 ||
        kind.mode.count > MAX_LOOP_COUNT)
    )
      warnings.push(`Repeat count must be from 0 to ${MAX_LOOP_COUNT}.`);
  }
  if (kind.type === "runMacro") {
    if (kind.macroId === "") warnings.push("Choose a saved macro.");
    else if (!macros.some((macro) => macro.id === kind.macroId))
      warnings.push("This macro is no longer saved.");
  }
  if (kind.type === "setVariable") {
    const variable = variables.find((entry) => entry.name === kind.name);
    if (!variable) warnings.push("Choose an existing variable.");
    else if (variable.kind !== kind.value.type)
      warnings.push(`This value must be a ${variable.kind}.`);
  }
  if (kind.type === "incrementVariable") {
    const variable = variables.find((entry) => entry.name === kind.name);
    if (!variable) warnings.push("Choose an existing Number variable.");
    else if (variable.kind !== "number")
      warnings.push("Only Number variables can be incremented.");
  }
  if (kind.type === "keyPress" && kind.combo.trim() === "")
    warnings.push("Choose a key or combination.");

  return (
    <section
      className="system-panel flex flex-col gap-4 p-5"
      aria-label="Node inspector"
      data-testid="wf-inspector"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="hud-label">Node</p>
          <h3 className="mt-1 font-semibold" data-testid="wf-inspector-title">
            {NODE_LABELS[type]}{" "}
            <span className="hud-chip ml-2 inline-flex items-center align-middle">
              INS
            </span>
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

      {problem && (
        <p
          role="alert"
          data-testid="wf-node-problem"
          className="hud-alert hud-alert--danger p-2 text-xs"
        >
          {problem.message}
        </p>
      )}
      {!problem && warnings.length > 0 && (
        <ul
          data-testid="wf-node-warnings"
          className="hud-alert hud-alert--warn flex-col gap-1 p-2 text-xs"
        >
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="hud-field-label">Label (optional)</span>
        <input
          value={node.label}
          disabled={disabled}
          maxLength={120}
          placeholder={NODE_LABELS[type]}
          onChange={(e) => onLabel(e.target.value)}
          data-testid="wf-node-label"
          className="hud-input"
        />
        <span className="text-xs text-muted">
          Shown on the canvas instead of the generated description.
        </span>
      </label>

      {kind.type === "mouseClick" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="hud-field-label">Button</span>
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
              className="hud-input"
            >
              <option value="left">Left</option>
              <option value="right">Right</option>
              <option value="middle">Middle</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="hud-field-label">Coordinate space</span>
            <select
              value={kind.coordinateMode ?? "screen"}
              disabled={disabled}
              onChange={(e) =>
                onChange({
                  ...kind,
                  coordinateMode: e.target.value as "screen" | "window",
                })
              }
              data-testid="wf-field-coordinate-mode"
              className="hud-input"
            >
              <option value="screen">Screen absolute</option>
              <option value="window">Window client relative</option>
            </select>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label={
                kind.coordinateMode === "window"
                  ? "X (client pixels)"
                  : "X (physical screen pixels)"
              }
              testId="wf-field-x"
              value={kind.x}
              min={-MAX_COORDINATE}
              max={MAX_COORDINATE}
              disabled={disabled}
              onChange={(x) => onChange({ ...kind, x })}
            />
            <NumberField
              label={
                kind.coordinateMode === "window"
                  ? "Y (client pixels)"
                  : "Y (physical screen pixels)"
              }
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
              label="Interval (milliseconds)"
              testId="wf-field-interval"
              value={kind.intervalMs}
              min={0}
              max={MAX_CLICK_INTERVAL_MS}
              disabled={disabled}
              onChange={(intervalMs) => onChange({ ...kind, intervalMs })}
            />
          </div>
          <p className="text-xs text-muted">
            {kind.coordinateMode === "window"
              ? "Offsets from the locked target's client-area origin. Requires a live foreground target; coordinates are resolved immediately before each click and refused if the point leaves the client area."
              : "Physical screen coordinates. If a window moves, the click lands on whatever is at that point."}
          </p>
        </>
      )}

      {kind.type === "keyPress" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="hud-field-label">
              Key or combination <RequiredMark />
            </span>
            <input
              value={kind.combo}
              disabled={disabled}
              placeholder="Ctrl+Shift+H"
              onChange={(e) => onChange({ ...kind, combo: e.target.value })}
              data-testid="wf-field-combo"
              className="hud-input"
            />
            <span className="text-xs text-muted">
              Examples: E, F5, Space, Ctrl+Shift+S. Modifiers press first and
              release in reverse.
            </span>
          </label>
          <div className="grid grid-cols-2 gap-2">
            <NumberField
              label="Hold (milliseconds)"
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
            label="Interval (milliseconds)"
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
          label="Wait (milliseconds)"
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
            <span className="hud-field-label">
              Saved macro <RequiredMark />
            </span>
            <select
              value={kind.macroId}
              disabled={disabled}
              onChange={(e) => onChange({ ...kind, macroId: e.target.value })}
              data-testid="wf-field-macro"
              className="hud-input"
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

      {kind.type === "setVariable" && (
        <>
          <VariableSelect
            label="Variable"
            testId="wf-field-variable"
            value={kind.name}
            variables={variables}
            disabled={disabled}
            onChange={(name) => {
              const variable = variables.find((v) => v.name === name);
              onChange({
                ...kind,
                name,
                value: defaultValue(variable?.kind ?? "number"),
              });
            }}
          />
          <ValueEditor
            label="Value"
            testId="wf-field-value"
            value={kind.value}
            disabled={disabled}
            onChange={(value) => onChange({ ...kind, value })}
          />
          <p className="text-xs text-muted">
            Values are typed workflow-local data. They are never interpreted as
            code.
          </p>
        </>
      )}

      {kind.type === "incrementVariable" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="hud-field-label">Number variable</span>
            <select
              value={kind.name}
              disabled={disabled}
              onChange={(e) => onChange({ ...kind, name: e.target.value })}
              data-testid="wf-field-increment-variable"
              className="hud-input"
            >
              <option value="">Choose a variable…</option>
              {numberVariables.map((variable) => (
                <option key={variable.name} value={variable.name}>
                  {variable.name}
                </option>
              ))}
              {kind.name !== "" &&
                !numberVariables.some(
                  (variable) => variable.name === kind.name,
                ) && <option value={kind.name}>{kind.name} (missing)</option>}
            </select>
          </label>
          <NumberField
            label="Add"
            testId="wf-field-increment-by"
            value={kind.by}
            min={-1000000}
            max={1000000}
            step={1}
            disabled={disabled}
            onChange={(by) => onChange({ ...kind, by })}
          />
          <p className="text-xs text-muted">
            Overflow is refused at run time; keep increments finite.
          </p>
        </>
      )}

      {kind.type === "condition" && (
        <>
          <ConditionEditor
            condition={kind.condition}
            variables={variables}
            disabled={disabled}
            onChange={(condition) => onChange({ ...kind, condition })}
          />
          <p className="text-xs text-muted">
            True and False are separate named outputs. Only the selected branch
            runs.
          </p>
        </>
      )}

      {kind.type === "loop" && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="hud-field-label">
              Repeat mode <RequiredMark />
            </span>
            <select
              value={kind.mode.type}
              disabled={disabled}
              onChange={(e) =>
                onChange({
                  ...kind,
                  mode:
                    e.target.value === "count"
                      ? { type: "count", count: 3 }
                      : {
                          type: "while",
                          condition: defaultConditionFor(variables),
                        },
                })
              }
              data-testid="wf-field-loop-mode"
              className="hud-input"
            >
              <option value="count">Repeat a set number of times</option>
              <option value="while">Repeat while a condition is true</option>
            </select>
          </label>
          {kind.mode.type === "count" ? (
            <NumberField
              label="Repeat how many times (0 skips the body)"
              testId="wf-field-loop-count"
              value={kind.mode.count}
              min={0}
              max={MAX_LOOP_COUNT}
              disabled={disabled}
              onChange={(count) =>
                onChange({ ...kind, mode: { type: "count", count } })
              }
            />
          ) : (
            <ConditionEditor
              condition={kind.mode.condition}
              variables={variables}
              disabled={disabled}
              onChange={(condition) =>
                onChange({ ...kind, mode: { type: "while", condition } })
              }
            />
          )}
          <p className="text-xs text-muted">
            Body returns to this Loop through its Body input; Exit continues
            after the loop. While loops stop at {MAX_LOOP_ITERATIONS}{" "}
            iterations.
          </p>
        </>
      )}

      {(kind.type === "start" || kind.type === "end") && (
        <p className="text-sm text-muted">
          {kind.type === "start"
            ? "Entry point. It has no settings; connect its Next output to the first action."
            : "Exit point. A workflow needs exactly one Start and one End."}
        </p>
      )}

      <p className="text-[0.7rem] text-muted" title="Node id">
        id {node.id} · x {Math.round(node.position.x)} · y{" "}
        {Math.round(node.position.y)}
      </p>
    </section>
  );
}

function VariableSelect({
  label,
  testId,
  value,
  variables,
  disabled,
  onChange,
}: {
  label: string;
  testId: string;
  value: string;
  variables: WorkflowVariable[];
  disabled: boolean;
  onChange: (name: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="hud-field-label">
        {label} <RequiredMark />
      </span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        data-testid={testId}
        className="hud-input"
      >
        <option value="">Choose a variable…</option>
        {variables.map((variable) => (
          <option key={variable.name} value={variable.name}>
            {variable.name} ({variable.kind})
          </option>
        ))}
        {value !== "" &&
          !variables.some((variable) => variable.name === value) && (
            <option value={value}>{value} (missing)</option>
          )}
      </select>
      {variables.length === 0 && (
        <span className="text-xs text-warn">
          Add a variable in the Variables panel before using this node.
        </span>
      )}
    </label>
  );
}

function ValueEditor({
  label,
  testId,
  value,
  disabled,
  onChange,
}: {
  label: string;
  testId: string;
  value: WorkflowVariableValue;
  disabled: boolean;
  onChange: (value: WorkflowVariableValue) => void;
}) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="hud-field-label">
        {label} <RequiredMark />
      </span>
      <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
        <select
          value={value.type}
          disabled={disabled}
          aria-label={`${label} type`}
          data-testid={`${testId}-type`}
          onChange={(e) => {
            const type = e.target.value as WorkflowVariableType;
            onChange(defaultValue(type));
          }}
          className="hud-input px-2 py-2"
        >
          <option value="number">Number</option>
          <option value="boolean">Boolean</option>
          <option value="string">String</option>
        </select>
        {value.type === "boolean" ? (
          <select
            value={value.value ? "true" : "false"}
            disabled={disabled}
            aria-label={label}
            data-testid={testId}
            onChange={(e) =>
              onChange({ type: "boolean", value: e.target.value === "true" })
            }
            className="hud-input px-2 py-2"
          >
            <option value="true">true</option>
            <option value="false">false</option>
          </select>
        ) : value.type === "number" ? (
          <input
            type="number"
            value={Number.isFinite(value.value) ? value.value : ""}
            disabled={disabled}
            aria-label={label}
            data-testid={testId}
            onChange={(e) =>
              onChange({ type: "number", value: Number(e.target.value) })
            }
            className="hud-input hud-input--number w-full px-2 py-2"
          />
        ) : (
          <input
            value={value.value}
            maxLength={MAX_STRING_VALUE_CHARS}
            disabled={disabled}
            aria-label={label}
            data-testid={testId}
            onChange={(e) =>
              onChange({ type: "string", value: e.target.value })
            }
            className="hud-input px-2 py-2"
          />
        )}
      </div>
    </div>
  );
}

function defaultConditionFor(variables: WorkflowVariable[]): WorkflowCondition {
  const variable = variables[0];
  if (!variable) {
    return {
      left: { source: "literal", value: { type: "boolean", value: true } },
      op: "isTrue",
    };
  }
  if (variable.kind === "boolean") {
    return {
      left: { source: "variable", name: variable.name },
      op: "isTrue",
    };
  }
  return {
    left: { source: "variable", name: variable.name },
    op: variable.kind === "number" ? "lt" : "eq",
    right: { source: "literal", value: defaultValue(variable.kind) },
  };
}

function leftType(
  condition: WorkflowCondition,
  variables: WorkflowVariable[],
): WorkflowVariableType {
  const left = condition.left;
  if (left.source === "literal") return left.value.type;
  return (
    variables.find((variable) => variable.name === left.name)?.kind ?? "number"
  );
}

function defaultRight(
  condition: WorkflowCondition,
  variables: WorkflowVariable[],
): WorkflowOperand {
  return {
    source: "literal",
    value: defaultValue(leftType(condition, variables)),
  };
}

function ConditionEditor({
  condition,
  variables,
  disabled,
  onChange,
}: {
  condition: WorkflowCondition;
  variables: WorkflowVariable[];
  disabled: boolean;
  onChange: (condition: WorkflowCondition) => void;
}) {
  const setLeft = (operand: WorkflowOperand) => {
    const next = { ...condition, left: operand };
    if (!isBooleanComparison(condition.op) && !next.right) {
      next.right = defaultRight(next, variables);
    }
    onChange(next);
  };
  const setOp = (op: WorkflowComparison) => {
    if (isBooleanComparison(op)) {
      const next = { ...condition, op };
      delete next.right;
      onChange(next);
      return;
    }
    onChange({
      ...condition,
      op,
      right: condition.right ?? defaultRight(condition, variables),
    });
  };
  return (
    <div className="hud-subpanel flex flex-col gap-2 p-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="hud-field-label">Left value</span>
        <select
          value={
            condition.left.source === "variable" ? condition.left.name : ""
          }
          disabled={disabled}
          onChange={(e) => {
            if (e.target.value === "") {
              setLeft({ source: "literal", value: defaultValue("number") });
            } else {
              setLeft({ source: "variable", name: e.target.value });
            }
          }}
          data-testid="wf-field-cond-left"
          className="hud-input px-2 py-2"
        >
          {variables.map((variable) => (
            <option key={variable.name} value={variable.name}>
              {variable.name} ({variable.kind})
            </option>
          ))}
          <option value="">Literal value…</option>
        </select>
      </label>
      {condition.left.source === "literal" && (
        <ValueEditor
          label="Left literal"
          testId="wf-field-cond-left-value"
          value={condition.left.value}
          disabled={disabled}
          onChange={(value) => setLeft({ source: "literal", value })}
        />
      )}
      <label className="flex flex-col gap-1 text-sm">
        <span className="hud-field-label">Comparison</span>
        <select
          value={condition.op}
          disabled={disabled}
          onChange={(e) => setOp(e.target.value as WorkflowComparison)}
          data-testid="wf-field-cond-op"
          className="hud-input px-2 py-2"
        >
          {COMPARISON_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {!isBooleanComparison(condition.op) && (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="hud-field-label">Right value</span>
            <select
              value={
                condition.right?.source === "variable"
                  ? condition.right.name
                  : ""
              }
              disabled={disabled}
              onChange={(e) => {
                if (e.target.value === "") {
                  onChange({
                    ...condition,
                    right: {
                      source: "literal",
                      value: defaultValue(leftType(condition, variables)),
                    },
                  });
                } else {
                  onChange({
                    ...condition,
                    right: { source: "variable", name: e.target.value },
                  });
                }
              }}
              data-testid="wf-field-cond-right-source"
              className="hud-input px-2 py-2"
            >
              {variables.map((variable) => (
                <option key={variable.name} value={variable.name}>
                  {variable.name} ({variable.kind})
                </option>
              ))}
              <option value="">Literal value…</option>
            </select>
          </label>
          {condition.right?.source === "variable" ? (
            <p className="text-xs text-muted">
              Compared with the variable {condition.right.name}. Both sides must
              have the same type.
            </p>
          ) : (
            <ValueEditor
              label="Right literal"
              testId="wf-field-cond-right"
              value={
                condition.right?.source === "literal"
                  ? condition.right.value
                  : defaultValue(leftType(condition, variables))
              }
              disabled={disabled}
              onChange={(value) =>
                onChange({
                  ...condition,
                  right: { source: "literal", value },
                })
              }
            />
          )}
        </>
      )}
      <p className="text-[0.65rem] text-muted">
        The left and right value types are checked before a run. Use is true /
        is false for a Boolean check.
      </p>
    </div>
  );
}

function RequiredMark() {
  return (
    <span className="text-danger" aria-hidden="true">
      *
    </span>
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
      <span className="hud-field-label">
        {label} <RequiredMark />
      </span>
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
        className="hud-input hud-input--number w-full"
      />
    </label>
  );
}
