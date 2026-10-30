import { Plus, Trash2 } from "lucide-react";
import type {
  WorkflowVariable,
  WorkflowVariableType,
  WorkflowVariableValue,
} from "../../lib/types";
import {
  MAX_STRING_VALUE_CHARS,
  MAX_VARIABLE_NAME_CHARS,
  MAX_VARIABLES,
} from "../../lib/workflow";

interface Props {
  variables: WorkflowVariable[];
  disabled: boolean;
  onAdd: (kind: WorkflowVariableType) => void;
  onUpdate: (index: number, patch: Partial<WorkflowVariable>) => void;
  onRemove: (name: string) => void;
}

/// Workflow-local variables are declarations, not scripts. The panel only edits
/// names, types and initial values; node references are validated before a run.
export function WorkflowVariablesPanel({
  variables,
  disabled,
  onAdd,
  onUpdate,
  onRemove,
}: Props) {
  return (
    <section
      className="system-panel flex flex-col gap-3 p-3 min-[1400px]:p-4"
      aria-label="Workflow variables"
      data-testid="wf-variables"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="hud-label">Variables</p>
          <p className="text-xs text-muted">
            Typed, workflow-local values. {variables.length}/{MAX_VARIABLES}.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(["number", "boolean", "string"] as WorkflowVariableType[]).map(
            (kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => onAdd(kind)}
                disabled={disabled || variables.length >= MAX_VARIABLES}
                data-testid={`wf-add-variable-${kind}`}
                className="focus-ring inline-flex items-center gap-1 rounded-md border border-primary/30 px-2 py-1 text-xs hover:bg-primary/10 disabled:opacity-40"
              >
                <Plus size={12} aria-hidden="true" />
                {kind}
              </button>
            ),
          )}
        </div>
      </div>

      {variables.length === 0 ? (
        <p className="text-xs text-muted" data-testid="wf-variables-empty">
          No variables yet. Add a Number, Boolean or String to use Set Variable,
          Condition and Loop nodes.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {variables.map((variable, index) => (
            <li
              key={index}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2"
            >
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="text-muted">Name</span>
                <input
                  value={variable.name}
                  disabled={disabled}
                  maxLength={MAX_VARIABLE_NAME_CHARS}
                  aria-label={`Variable ${index + 1} name`}
                  data-testid={`wf-variable-name-${index}`}
                  onChange={(e) => onUpdate(index, { name: e.target.value })}
                  className="focus-ring min-w-0 rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-xs"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-xs">
                <span className="text-muted">Initial {variable.kind}</span>
                <VariableInitial
                  value={variable.initial}
                  disabled={disabled}
                  testId={`wf-variable-value-${index}`}
                  onChange={(initial) => onUpdate(index, { initial })}
                />
              </label>
              <button
                type="button"
                onClick={() => onRemove(variable.name)}
                disabled={disabled}
                aria-label={`Remove variable ${variable.name}`}
                data-testid={`wf-variable-remove-${index}`}
                className="focus-ring rounded p-1.5 text-danger hover:bg-danger/10 disabled:opacity-40"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function VariableInitial({
  value,
  disabled,
  testId,
  onChange,
}: {
  value: WorkflowVariableValue;
  disabled: boolean;
  testId: string;
  onChange: (value: WorkflowVariableValue) => void;
}) {
  if (value.type === "boolean") {
    return (
      <select
        value={value.value ? "true" : "false"}
        disabled={disabled}
        aria-label="Initial boolean value"
        data-testid={testId}
        onChange={(e) =>
          onChange({ type: "boolean", value: e.target.value === "true" })
        }
        className="focus-ring min-w-0 rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-xs"
      >
        <option value="false">false</option>
        <option value="true">true</option>
      </select>
    );
  }
  if (value.type === "number") {
    return (
      <input
        type="number"
        value={Number.isFinite(value.value) ? value.value : ""}
        disabled={disabled}
        aria-label="Initial number value"
        data-testid={testId}
        onChange={(e) =>
          onChange({ type: "number", value: Number(e.target.value) })
        }
        className="focus-ring min-w-0 rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-xs tabular-nums"
      />
    );
  }
  return (
    <input
      value={value.value}
      maxLength={MAX_STRING_VALUE_CHARS}
      disabled={disabled}
      aria-label="Initial string value"
      data-testid={testId}
      onChange={(e) => onChange({ type: "string", value: e.target.value })}
      className="focus-ring min-w-0 rounded-md border border-primary/30 bg-bg px-2 py-1.5 text-xs"
    />
  );
}
