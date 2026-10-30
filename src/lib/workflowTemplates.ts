import type {
  WorkflowCondition,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeKind,
  WorkflowVariable,
} from "./types";

/**
 * Built-in, local workflow templates. They are ordinary schema-2 documents: no
 * template is fetched, nothing starts automatically, and creating one saves the
 * template only after a fresh workflow id exists.
 */
export type TemplateId =
  | "click-loop"
  | "keyboard-sequence"
  | "conditional-action"
  | "counter-repetition";

export interface WorkflowTemplate {
  id: TemplateId;
  name: string;
  summary: string;
  detail: string;
  variables: WorkflowVariable[];
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

function node(
  id: string,
  kind: WorkflowNodeKind,
  x: number,
  y: number,
): WorkflowNode {
  return { id, ...kind, position: { x, y } };
}

function edge(
  id: string,
  source: string,
  target: string,
  sourcePort: WorkflowEdge["sourcePort"] = "next",
  targetPort: WorkflowEdge["targetPort"] = "next",
): WorkflowEdge {
  return { id, source, target, sourcePort, targetPort };
}

function condition(
  left: WorkflowCondition["left"],
  op: WorkflowCondition["op"],
  right?: WorkflowCondition["right"],
): WorkflowCondition {
  return right ? { left, op, right } : { left, op };
}

const clickLoop: WorkflowTemplate = {
  id: "click-loop",
  name: "Simple click loop",
  summary: "Repeat five left clicks with a short pause.",
  detail:
    "A counted Loop runs five clicks, waits 200 ms between clicks, then exits to End. The five repetitions are a bounded default, and the fixed coordinates can be edited before running.",
  variables: [],
  nodes: [
    node("start-1", { type: "start" }, 40, 180),
    node(
      "tpl-loop",
      { type: "loop", mode: { type: "count", count: 5 } },
      270,
      160,
    ),
    node(
      "tpl-click",
      {
        type: "mouseClick",
        button: "left",
        x: 400,
        y: 400,
        count: 1,
        intervalMs: 100,
      },
      520,
      50,
    ),
    node("tpl-delay", { type: "delay", durationMs: 200 }, 760, 50),
    node("end-1", { type: "end" }, 1030, 160),
  ],
  edges: [
    edge("e-start-loop", "start-1", "tpl-loop"),
    edge("e-body-click", "tpl-loop", "tpl-click", "body"),
    edge("e-click-delay", "tpl-click", "tpl-delay"),
    edge("e-delay-back", "tpl-delay", "tpl-loop", "next", "body"),
    edge("e-exit-end", "tpl-loop", "end-1", "exit"),
  ],
};

const keyboardSequence: WorkflowTemplate = {
  id: "keyboard-sequence",
  name: "Keyboard sequence",
  summary: "Press E, wait half a second, then press Q.",
  detail:
    "Two Key Press nodes with a 500 ms Delay between them. Use the inspector to change the keys, hold time or pause. Nothing runs until you press Run.",
  variables: [],
  nodes: [
    node("start-1", { type: "start" }, 40, 180),
    node(
      "tpl-key-e",
      { type: "keyPress", combo: "E", holdMs: 50, count: 1, intervalMs: 100 },
      260,
      180,
    ),
    node("tpl-wait", { type: "delay", durationMs: 500 }, 500, 180),
    node(
      "tpl-key-q",
      { type: "keyPress", combo: "Q", holdMs: 50, count: 1, intervalMs: 100 },
      740,
      180,
    ),
    node("end-1", { type: "end" }, 980, 180),
  ],
  edges: [
    edge("e-start-e", "start-1", "tpl-key-e"),
    edge("e-e-wait", "tpl-key-e", "tpl-wait"),
    edge("e-wait-q", "tpl-wait", "tpl-key-q"),
    edge("e-q-end", "tpl-key-q", "end-1"),
  ],
};

const conditionalAction: WorkflowTemplate = {
  id: "conditional-action",
  name: "Conditional action",
  summary: "Choose E or Q from a Boolean variable.",
  detail:
    "A Boolean variable named flag starts true. The Condition sends True to E and False to Q; both branches rejoin at End. Edit the initial value or the comparison in the Variables and inspector panels.",
  variables: [
    {
      name: "flag",
      kind: "boolean",
      initial: { type: "boolean", value: true },
    },
  ],
  nodes: [
    node("start-1", { type: "start" }, 40, 200),
    node(
      "tpl-condition",
      {
        type: "condition",
        condition: condition({ source: "variable", name: "flag" }, "isTrue"),
      },
      250,
      190,
    ),
    node(
      "tpl-yes",
      { type: "keyPress", combo: "E", holdMs: 50, count: 1, intervalMs: 100 },
      540,
      70,
    ),
    node(
      "tpl-no",
      { type: "keyPress", combo: "Q", holdMs: 50, count: 1, intervalMs: 100 },
      540,
      300,
    ),
    node("end-1", { type: "end" }, 820, 190),
  ],
  edges: [
    edge("e-start-if", "start-1", "tpl-condition"),
    edge("e-if-true", "tpl-condition", "tpl-yes", "true"),
    edge("e-if-false", "tpl-condition", "tpl-no", "false"),
    edge("e-yes-end", "tpl-yes", "end-1"),
    edge("e-no-end", "tpl-no", "end-1"),
  ],
};

const counterRepetition: WorkflowTemplate = {
  id: "counter-repetition",
  name: "Counter-based repetition",
  summary: "Repeat three key presses while a counter is below 3.",
  detail:
    "A Number variable named counter starts at 0. A While Loop presses E, adds one to counter, and repeats until counter reaches 3. The loop is bounded at 1000 iterations even if the condition never becomes false.",
  variables: [
    {
      name: "counter",
      kind: "number",
      initial: { type: "number", value: 0 },
    },
  ],
  nodes: [
    node("start-1", { type: "start" }, 40, 180),
    node(
      "tpl-set",
      {
        type: "setVariable",
        name: "counter",
        value: { type: "number", value: 0 },
      },
      240,
      180,
    ),
    node(
      "tpl-while",
      {
        type: "loop",
        mode: {
          type: "while",
          condition: condition({ source: "variable", name: "counter" }, "lt", {
            source: "literal",
            value: { type: "number", value: 3 },
          }),
        },
      },
      470,
      160,
    ),
    node(
      "tpl-key",
      { type: "keyPress", combo: "E", holdMs: 50, count: 1, intervalMs: 100 },
      720,
      50,
    ),
    node(
      "tpl-inc",
      { type: "incrementVariable", name: "counter", by: 1 },
      940,
      50,
    ),
    node("end-1", { type: "end" }, 1190, 160),
  ],
  edges: [
    edge("e-start-set", "start-1", "tpl-set"),
    edge("e-set-while", "tpl-set", "tpl-while"),
    edge("e-body-key", "tpl-while", "tpl-key", "body"),
    edge("e-key-inc", "tpl-key", "tpl-inc"),
    edge("e-inc-back", "tpl-inc", "tpl-while", "next", "body"),
    edge("e-exit-end", "tpl-while", "end-1", "exit"),
  ],
};

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  clickLoop,
  keyboardSequence,
  conditionalAction,
  counterRepetition,
];

/** Fresh document for a template. The caller supplies the new workflow id and time. */
export function templateDocument(
  template: WorkflowTemplate,
  id: string,
  createdAt: string,
): WorkflowDocument {
  return {
    schemaVersion: 2,
    id,
    name: template.name,
    createdAt,
    modifiedAt: createdAt,
    variables: template.variables.map((variable) => ({
      ...variable,
      initial: { ...variable.initial } as WorkflowVariable["initial"],
    })),
    nodes: template.nodes.map((entry) => ({
      ...entry,
      position: entry.position ? { ...entry.position } : undefined,
    })) as WorkflowNode[],
    edges: template.edges.map((entry) => ({ ...entry })),
  };
}
