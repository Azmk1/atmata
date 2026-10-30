import type {
  MouseButton,
  WorkflowComparison,
  WorkflowCondition,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeKind,
  WorkflowNodeType,
  WorkflowOperand,
  WorkflowPort,
  WorkflowPosition,
  WorkflowProblem,
  WorkflowVariable,
  WorkflowVariableType,
  WorkflowVariableValue,
} from "./types";

/**
 * Mirrors the limits in src-tauri/src/workflows/model.rs. The backend enforces them
 * again on save, validate and run; these constants let the editor explain a problem
 * before the user presses anything.
 */
export const MAX_NODES = 200;
export const MAX_EDGES = 400;
export const MAX_VARIABLES = 16;
export const MAX_WORKFLOW_NAME_CHARS = 80;
export const MAX_VARIABLE_NAME_CHARS = 32;
export const MAX_STRING_VALUE_CHARS = 200;
export const MAX_NODE_LABEL_CHARS = 120;
export const MAX_NODE_DELAY_MS = 10 * 60 * 1000;
export const MAX_TOTAL_DELAY_MS = 60 * 60 * 1000;
export const MAX_CLICK_COUNT = 1000;
export const MAX_CLICK_INTERVAL_MS = 60_000;
export const MAX_KEY_COUNT = 1000;
export const MAX_KEY_HOLD_MS = 3_000;
export const MAX_KEY_INTERVAL_MS = 60_000;
export const MAX_COORDINATE = 1_000_000;
export const MAX_REPEAT = 1000;
export const MAX_LOOP_COUNT = 1000;
export const MAX_LOOP_ITERATIONS = 1000;
export const MAX_EXECUTION_STEPS = 100_000;
export const MAX_LOOP_DEPTH = 8;
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 8;
export const MAX_NODE_ID_CHARS = 64;

export const NODE_LABELS: Record<WorkflowNodeType, string> = {
  start: "Start",
  mouseClick: "Click",
  keyPress: "Press keys",
  delay: "Wait",
  runMacro: "Run saved macro",
  setVariable: "Store a value",
  incrementVariable: "Add to a number",
  condition: "If this is true",
  loop: "Repeat",
  end: "End",
};

const BUTTON_LABELS: Record<MouseButton, string> = {
  left: "Left",
  right: "Right",
  middle: "Middle",
};

const COMPARISON_SYMBOLS: Record<WorkflowComparison, string> = {
  eq: "==",
  ne: "!=",
  lt: "<",
  lte: "<=",
  gt: ">",
  gte: ">=",
  isTrue: "is true",
  isFalse: "is false",
};

export const COMPARISON_OPTIONS: {
  value: WorkflowComparison;
  label: string;
}[] = [
  { value: "eq", label: "== equals" },
  { value: "ne", label: "!= not equal" },
  { value: "lt", label: "< less than" },
  { value: "lte", label: "<= at most" },
  { value: "gt", label: "> greater than" },
  { value: "gte", label: ">= at least" },
  { value: "isTrue", label: "is true" },
  { value: "isFalse", label: "is false" },
];

export const PORT_LABELS: Record<WorkflowPort, string> = {
  next: "Next",
  true: "True",
  false: "False",
  body: "Body",
  exit: "Exit",
};

export function edgeSourcePort(edge: WorkflowEdge): WorkflowPort {
  return edge.sourcePort ?? "next";
}

export function edgeTargetPort(edge: WorkflowEdge): WorkflowPort {
  return edge.targetPort ?? "next";
}

export function isBooleanComparison(op: WorkflowComparison): boolean {
  return op === "isTrue" || op === "isFalse";
}

export function variableTypeOf(
  value: WorkflowVariableValue,
): WorkflowVariableType {
  return value.type;
}

export function defaultValue(
  type: WorkflowVariableType,
): WorkflowVariableValue {
  switch (type) {
    case "number":
      return { type: "number", value: 0 };
    case "boolean":
      return { type: "boolean", value: false };
    case "string":
      return { type: "string", value: "" };
  }
}

export function formatValue(value: WorkflowVariableValue): string {
  switch (value.type) {
    case "number":
      return Number.isInteger(value.value)
        ? `${value.value}`
        : `${value.value}`;
    case "boolean":
      return value.value ? "true" : "false";
    case "string":
      return `"${value.value}"`;
  }
}

export function describeOperand(operand: WorkflowOperand): string {
  return operand.source === "variable"
    ? operand.name
    : formatValue(operand.value);
}

export function describeCondition(condition: WorkflowCondition): string {
  const left = describeOperand(condition.left);
  const symbol = COMPARISON_SYMBOLS[condition.op];
  if (isBooleanComparison(condition.op)) return `${left} ${symbol}`;
  return `${left} ${symbol} ${
    condition.right ? describeOperand(condition.right) : "?"
  }`;
}

/// Human-readable description of a node's configuration.
export function describeNode(kind: WorkflowNodeKind): string {
  switch (kind.type) {
    case "start":
      return "Start";
    case "end":
      return "End";
    case "mouseClick":
      return `Click ${BUTTON_LABELS[kind.button].toLowerCase()}${
        kind.count > 1 ? ` ${kind.count} times` : ""
      } at ${kind.x}, ${kind.y}`;
    case "keyPress":
      return `Press ${kind.combo}${kind.count > 1 ? ` ${kind.count} times` : ""}`;
    case "delay":
      return `Wait ${kind.durationMs} ms`;
    case "runMacro":
      return `Run a saved macro${
        kind.repeatCount > 1 || kind.speed !== 1
          ? ` ${kind.repeatCount} times at ${kind.speed}×`
          : ""
      }`;
    case "setVariable":
      return `Store ${formatValue(kind.value)} in ${kind.name || "a variable"}`;
    case "incrementVariable":
      return `Add ${kind.by} to ${kind.name || "a number"}`;
    case "condition":
      return `If ${describeCondition(kind.condition)}`;
    case "loop":
      return kind.mode.type === "count"
        ? `Repeat ${kind.mode.count} ${kind.mode.count === 1 ? "time" : "times"}`
        : `Repeat while ${describeCondition(kind.mode.condition)}`;
  }
}

/// Title shown on the node: the user's label when set, otherwise the description.
export function nodeTitle(node: WorkflowNode): string {
  const label = (node.label ?? "").trim();
  return label === "" ? describeNode(node) : label;
}

/// The same rule for an editor node, whose configuration is nested in `kind`.
export function nodeTitleFromEditor(node: {
  kind: WorkflowNodeKind;
  label: string;
}): string {
  const label = node.label.trim();
  return label === "" ? describeNode(node.kind) : label;
}

/// Whether `id` matches the backend's node-id rule.
export function isSafeNodeId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id);
}

export function isSafeVariableName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(name);
}

function defaultCondition(variables: WorkflowVariable[]): WorkflowCondition {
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

/// Default configuration for a newly added node.
export function defaultKind(
  type: WorkflowNodeType,
  variables: WorkflowVariable[] = [],
): WorkflowNodeKind {
  const number = variables.find((v) => v.kind === "number");
  switch (type) {
    case "start":
      return { type: "start" };
    case "end":
      return { type: "end" };
    case "mouseClick":
      return {
        type: "mouseClick",
        button: "left",
        x: 400,
        y: 400,
        count: 1,
        intervalMs: 100,
      };
    case "keyPress":
      return {
        type: "keyPress",
        combo: "E",
        holdMs: 50,
        count: 1,
        intervalMs: 100,
      };
    case "delay":
      return { type: "delay", durationMs: 500 };
    case "runMacro":
      return { type: "runMacro", macroId: "", repeatCount: 1, speed: 1 };
    case "setVariable":
      return {
        type: "setVariable",
        name: variables[0]?.name ?? "",
        value: defaultValue(variables[0]?.kind ?? "number"),
      };
    case "incrementVariable":
      return {
        type: "incrementVariable",
        name: number?.name ?? "",
        by: 1,
      };
    case "condition":
      return {
        type: "condition",
        condition: defaultCondition(variables),
      };
    case "loop":
      return {
        type: "loop",
        mode:
          number || variables.some((v) => v.kind === "boolean")
            ? { type: "while", condition: defaultCondition(variables) }
            : { type: "count", count: 3 },
      };
  }
}

/**
 * Structural and configuration validation, mirroring `workflows::validate`.
 * `macroIds` is the set of saved macros; the backend re-checks that each macro is
 * loadable and replayable when the workflow is validated or run.
 */
export function validateWorkflow(
  doc: WorkflowDocument,
  macroIds: ReadonlySet<string>,
  options: { requireMacros?: boolean } = {},
): WorkflowProblem | null {
  const requireMacros = options.requireMacros ?? true;
  const variables = doc.variables ?? [];
  const name = doc.name.trim();
  if (name === "")
    return { message: "Give the workflow a name before saving or running it." };
  if (name.length > MAX_WORKFLOW_NAME_CHARS)
    return {
      message: `Workflow name must be at most ${MAX_WORKFLOW_NAME_CHARS} characters.`,
    };
  if (variables.length > MAX_VARIABLES)
    return {
      message: `This workflow has ${variables.length} variables, more than the ${MAX_VARIABLES} supported.`,
    };
  if (doc.nodes.length > MAX_NODES)
    return {
      message: `This workflow has ${doc.nodes.length} nodes, more than the ${MAX_NODES} supported.`,
    };
  if (doc.edges.length > MAX_EDGES)
    return {
      message: `This workflow has ${doc.edges.length} connections, more than the ${MAX_EDGES} supported.`,
    };

  const variableNames = new Set<string>();
  for (const variable of variables) {
    if (!isSafeVariableName(variable.name))
      return {
        message: `Variable name "${variable.name}" is not valid. Use letters, digits and underscores, starting with a letter or underscore.`,
      };
    if (variableNames.has(variable.name))
      return { message: `Two variables share the name "${variable.name}".` };
    variableNames.add(variable.name);
    const valueProblem = checkValue(variable.initial);
    if (valueProblem)
      return { message: `Variable "${variable.name}": ${valueProblem}` };
    if (variable.initial.type !== variable.kind)
      return {
        message: `Variable "${variable.name}" is declared ${variable.kind} but starts with a ${variable.initial.type} value.`,
      };
  }
  const byVariable = new Map(
    variables.map((variable) => [variable.name, variable]),
  );

  const byId = new Map<string, WorkflowNode>();
  for (const node of doc.nodes) {
    if (!isSafeNodeId(node.id))
      return { message: `Node id "${node.id}" is not a valid id.` };
    if (byId.has(node.id))
      return {
        message: `Two nodes share the id "${node.id}".`,
        nodeId: node.id,
      };
    if ((node.label ?? "").length > MAX_NODE_LABEL_CHARS)
      return {
        message: `The label for "${nodeTitle(node)}" is longer than ${MAX_NODE_LABEL_CHARS} characters.`,
        nodeId: node.id,
      };
    if (doc.schemaVersion === 1 && isPhase3bKind(node))
      return {
        message:
          "Variables, conditions and loops need schema version 2. Save the workflow to upgrade it.",
        nodeId: node.id,
      };
    byId.set(node.id, node);
  }
  if (doc.schemaVersion === 1 && variables.length > 0)
    return {
      message:
        "Variables need schema version 2. Save the workflow to upgrade it.",
    };

  const starts = doc.nodes.filter((n) => n.type === "start");
  const ends = doc.nodes.filter((n) => n.type === "end");
  if (starts.length === 0)
    return { message: "Add a Start node: the workflow needs one." };
  if (starts.length > 1)
    return {
      message: `A workflow can have only one Start node (found ${starts.length}).`,
      nodeId: starts[1].id,
    };
  if (ends.length === 0)
    return { message: "Add an End node: the workflow needs one." };
  if (ends.length > 1)
    return {
      message: `A workflow can have only one End node (found ${ends.length}).`,
      nodeId: ends[1].id,
    };

  const outgoing = new Map<string, WorkflowEdge[]>();
  const incoming = new Map<string, WorkflowEdge[]>();
  const outPorts = new Map<string, number>();
  const inPorts = new Map<string, number>();
  const pairs = new Set<string>();
  const edgeIds = new Set<string>();

  for (const edge of doc.edges) {
    if (edge.id === "" || edge.id.length > 64)
      return { message: "A connection has an invalid id." };
    if (edgeIds.has(edge.id))
      return {
        message: "Two connections share the same id. Recreate one of them.",
      };
    edgeIds.add(edge.id);
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    if (!source)
      return {
        message: `A connection starts at "${edge.source}", which is not in this workflow.`,
      };
    if (!target)
      return {
        message: `A connection ends at "${edge.target}", which is not in this workflow.`,
      };
    if (edge.source === edge.target)
      return {
        message: `"${nodeTitle(source)}" is connected to itself.`,
        nodeId: source.id,
      };
    const pair = `${edge.source}->${edge.target}`;
    if (pairs.has(pair))
      return {
        message: `Two connections join "${nodeTitle(source)}" to "${nodeTitle(target)}". Use a different port or remove one.`,
      };
    pairs.add(pair);

    const sourcePort = edgeSourcePort(edge);
    const targetPort = edgeTargetPort(edge);
    if (source.type === "condition") {
      if (sourcePort !== "true" && sourcePort !== "false")
        return {
          message: "A Condition must use its True or False output, not Next.",
          nodeId: source.id,
        };
    } else if (source.type === "loop") {
      if (sourcePort !== "body" && sourcePort !== "exit")
        return {
          message: "A Loop must use its Body or Exit output.",
          nodeId: source.id,
        };
    } else if (source.type === "end") {
      return {
        message: "The End node cannot have an outgoing connection.",
        nodeId: source.id,
      };
    } else if (sourcePort !== "next") {
      return {
        message: `"${nodeTitle(source)}" only has a Next output, not a ${PORT_LABELS[sourcePort]} output.`,
        nodeId: source.id,
      };
    }

    if (target.type === "loop") {
      if (targetPort !== "next" && targetPort !== "body")
        return {
          message:
            "A Loop accepts a Next entry or a Body back-edge, not this port.",
          nodeId: target.id,
        };
    } else if (targetPort !== "next") {
      return {
        message: `"${nodeTitle(target)}" has no ${PORT_LABELS[targetPort]} input.`,
        nodeId: target.id,
      };
    }
    if (target.type === "start")
      return {
        message: "The Start node cannot have an incoming connection.",
        nodeId: target.id,
      };

    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge]);
    const outKey = `${edge.source}:${sourcePort}`;
    outPorts.set(outKey, (outPorts.get(outKey) ?? 0) + 1);
    const inKey = `${edge.target}:${targetPort}`;
    inPorts.set(inKey, (inPorts.get(inKey) ?? 0) + 1);
  }

  const outCount = (id: string, port: WorkflowPort) =>
    outPorts.get(`${id}:${port}`) ?? 0;
  const inCount = (id: string, port: WorkflowPort) =>
    inPorts.get(`${id}:${port}`) ?? 0;
  const allIn = (id: string) => incoming.get(id)?.length ?? 0;

  for (const node of doc.nodes) {
    if (node.type === "start") {
      if (allIn(node.id) > 0)
        return {
          message: "The Start node cannot have an incoming connection.",
          nodeId: node.id,
        };
      if (outCount(node.id, "next") !== 1)
        return {
          message: `The Start node needs exactly one Next connection (has ${outCount(node.id, "next")}).`,
          nodeId: node.id,
        };
    } else if (node.type === "end") {
      if (allIn(node.id) === 0)
        return {
          message: "The End node needs at least one incoming connection.",
          nodeId: node.id,
        };
    } else if (node.type === "condition") {
      if (inCount(node.id, "next") === 0)
        return {
          message: '"Condition" is not connected to the Start path.',
          nodeId: node.id,
        };
      const yes = outCount(node.id, "true");
      const no = outCount(node.id, "false");
      if (yes !== 1 || no !== 1)
        return {
          message: `A Condition needs one True and one False connection (True ${yes}, False ${no}).`,
          nodeId: node.id,
        };
      if (outCount(node.id, "next") !== 0)
        return {
          message: "A Condition cannot also use a Next connection.",
          nodeId: node.id,
        };
    } else if (node.type === "loop") {
      if (inCount(node.id, "next") === 0)
        return {
          message: "A Loop needs a Next entry from the code before it.",
          nodeId: node.id,
        };
      const body = outCount(node.id, "body");
      const exit = outCount(node.id, "exit");
      if (body !== 1 || exit !== 1)
        return {
          message: `A Loop needs one Body and one Exit connection (Body ${body}, Exit ${exit}).`,
          nodeId: node.id,
        };
      if (inCount(node.id, "body") !== 1)
        return {
          message: `A Loop needs exactly one Body back-edge into its body input (has ${inCount(node.id, "body")}).`,
          nodeId: node.id,
        };
      if (outCount(node.id, "next") !== 0)
        return {
          message: "A Loop cannot also use a Next connection.",
          nodeId: node.id,
        };
    } else {
      if (allIn(node.id) === 0)
        return {
          message: `"${nodeTitle(node)}" is not connected to the Start path.`,
          nodeId: node.id,
        };
      if (outCount(node.id, "next") > 1)
        return {
          message: `"${nodeTitle(node)}" has more than one Next connection; use one named output per port.`,
          nodeId: node.id,
        };
    }
  }

  const start = starts[0];
  const reachable = new Set<string>();
  const stack = [start.id];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const edge of outgoing.get(id) ?? []) stack.push(edge.target);
  }
  for (const node of doc.nodes) {
    if (!reachable.has(node.id))
      return {
        message: `"${nodeTitle(node)}" is not reachable from Start. Connect it or delete it.`,
        nodeId: node.id,
      };
  }

  // A body back-edge is the only permitted cycle. Everything else is a DAG.
  const colors = new Map<string, 0 | 1 | 2>();
  const visit = (id: string): WorkflowProblem | null => {
    colors.set(id, 1);
    for (const edge of outgoing.get(id) ?? []) {
      if (edgeTargetPort(edge) === "body") continue;
      const color = colors.get(edge.target) ?? 0;
      if (color === 0) {
        const problem = visit(edge.target);
        if (problem) return problem;
      } else if (color === 1) {
        const node = byId.get(edge.target)!;
        return {
          message: `"${nodeTitle(node)}" is part of a cycle. Only a Loop's Body back-edge may repeat.`,
          nodeId: node.id,
        };
      }
    }
    colors.set(id, 2);
    return null;
  };
  for (const node of doc.nodes) {
    if ((colors.get(node.id) ?? 0) === 0) {
      const problem = visit(node.id);
      if (problem) return problem;
    }
  }

  const regions = new Map<string, Set<string>>();
  for (const node of doc.nodes) {
    if (node.type !== "loop") continue;
    const bodyEdge = (outgoing.get(node.id) ?? []).find(
      (edge) => edgeSourcePort(edge) === "body",
    );
    if (!bodyEdge) continue;
    const bodyEntry = bodyEdge.target;
    if (byId.get(bodyEntry)?.type === "end")
      return {
        message: "A Loop body cannot be the End node.",
        nodeId: node.id,
      };
    const backEdges = (incoming.get(node.id) ?? []).filter(
      (edge) => edgeTargetPort(edge) === "body",
    );
    if (backEdges.length !== 1)
      return {
        message: "A Loop needs exactly one body back-edge.",
        nodeId: node.id,
      };

    const body = new Set<string>();
    const bodyStack = [bodyEntry];
    while (bodyStack.length > 0) {
      const id = bodyStack.pop()!;
      if (id === node.id) continue;
      if (body.has(id)) continue;
      body.add(id);
      for (const edge of outgoing.get(id) ?? []) {
        if (edge.target === node.id && edgeTargetPort(edge) === "body")
          continue;
        bodyStack.push(edge.target);
      }
    }
    if (body.size === 0)
      return {
        message: "A Loop body must contain at least one node.",
        nodeId: node.id,
      };
    if (body.has(ends[0].id))
      return {
        message: "A Loop body must return to its Loop, not reach End directly.",
        nodeId: node.id,
      };
    for (const id of body) {
      for (const edge of outgoing.get(id) ?? []) {
        if (edge.target === node.id) {
          if (edgeTargetPort(edge) !== "body")
            return {
              message: "A loop body must return through the Loop's Body input.",
              nodeId: node.id,
            };
        } else if (!body.has(edge.target)) {
          return {
            message:
              "A branch leaves the Loop body. Every body path must return to the Loop.",
            nodeId: node.id,
          };
        }
      }
    }
    for (const edge of doc.edges) {
      if (!body.has(edge.target)) continue;
      const fromOutside = !body.has(edge.source);
      const isEntry =
        edge.target === bodyEntry &&
        edge.source === node.id &&
        edgeSourcePort(edge) === "body";
      if (fromOutside && !isEntry)
        return {
          message:
            "A connection outside the Loop enters its body. Use the Loop's Body output instead.",
          nodeId: node.id,
        };
    }
    const exitEdge = (outgoing.get(node.id) ?? []).find(
      (edge) => edgeSourcePort(edge) === "exit",
    );
    if (exitEdge && body.has(exitEdge.target))
      return {
        message:
          "A Loop's Exit enters its own body. Point Exit after the loop.",
        nodeId: node.id,
      };
    regions.set(node.id, body);
  }
  for (const node of doc.nodes) {
    if (node.type !== "loop") continue;
    let depth = 1;
    for (const [loopId, region] of regions) {
      if (loopId !== node.id && region.has(node.id)) depth += 1;
    }
    if (depth > MAX_LOOP_DEPTH)
      return {
        message: `Loops may be nested at most ${MAX_LOOP_DEPTH} levels deep.`,
        nodeId: node.id,
      };
  }

  let totalDelay = 0;
  for (const node of doc.nodes) {
    const problem = validateNodeConfig(
      node,
      requireMacros ? macroIds : null,
      byVariable,
    );
    if (problem) return problem;
    if (node.type === "delay") {
      totalDelay += node.durationMs;
      if (totalDelay > MAX_TOTAL_DELAY_MS)
        return {
          message: `The delays in this workflow add up to more than ${MAX_TOTAL_DELAY_MS} ms.`,
        };
    }
  }

  return null;
}

function isPhase3bKind(node: WorkflowNode): boolean {
  return (
    node.type === "setVariable" ||
    node.type === "incrementVariable" ||
    node.type === "condition" ||
    node.type === "loop"
  );
}

function checkValue(value: WorkflowVariableValue): string | null {
  if (value.type === "number" && !Number.isFinite(value.value))
    return "the number must be finite.";
  if (value.type === "string" && value.value.length > MAX_STRING_VALUE_CHARS)
    return `the string must be at most ${MAX_STRING_VALUE_CHARS} characters.`;
  return null;
}

function configProblem(node: WorkflowNode, detail: string): WorkflowProblem {
  return {
    message: `Node "${nodeTitle(node)}": ${detail}`,
    nodeId: node.id,
  };
}

function operandType(
  node: WorkflowNode,
  operand: WorkflowOperand,
  vars: ReadonlyMap<string, WorkflowVariable>,
): WorkflowVariableType | WorkflowProblem {
  if (operand.source === "variable") {
    if (operand.name.trim() === "")
      return configProblem(node, "choose a variable for this comparison.");
    const variable = vars.get(operand.name);
    if (!variable)
      return configProblem(
        node,
        `the variable "${operand.name}" is not declared.`,
      );
    return variable.kind;
  }
  const valueProblem = checkValue(operand.value);
  if (valueProblem) return configProblem(node, valueProblem);
  return operand.value.type;
}

function validateCondition(
  node: WorkflowNode,
  condition: WorkflowCondition,
  vars: ReadonlyMap<string, WorkflowVariable>,
): WorkflowProblem | null {
  const left = operandType(node, condition.left, vars);
  if (typeof left !== "string") return left;
  if (isBooleanComparison(condition.op)) {
    if (condition.right)
      return configProblem(
        node,
        `"${COMPARISON_SYMBOLS[condition.op]}" does not take a right-hand value.`,
      );
    if (left !== "boolean")
      return configProblem(
        node,
        `"${COMPARISON_SYMBOLS[condition.op]}" only works on a Boolean, but the left side is a ${left}.`,
      );
    return null;
  }
  if (!condition.right)
    return configProblem(
      node,
      `give the ${COMPARISON_SYMBOLS[condition.op]} comparison a right-hand value.`,
    );
  const right = operandType(node, condition.right, vars);
  if (typeof right !== "string") return right;
  if (condition.op === "eq" || condition.op === "ne") {
    if (left !== right)
      return configProblem(
        node,
        `cannot compare a ${left} with a ${right}. Both sides must have the same type.`,
      );
    return null;
  }
  if (left !== "number" || right !== "number")
    return configProblem(
      node,
      "numeric comparisons need Number values on both sides.",
    );
  return null;
}

function validateNodeConfig(
  node: WorkflowNode,
  macroIds: ReadonlySet<string> | null,
  vars: ReadonlyMap<string, WorkflowVariable>,
): WorkflowProblem | null {
  const at = (detail: string): WorkflowProblem => configProblem(node, detail);
  switch (node.type) {
    case "start":
    case "end":
      return null;
    case "mouseClick":
      if (
        !Number.isInteger(node.count) ||
        node.count < 1 ||
        node.count > MAX_CLICK_COUNT
      )
        return at(`set a click count from 1 to ${MAX_CLICK_COUNT}.`);
      if (
        !Number.isInteger(node.intervalMs) ||
        node.intervalMs < 0 ||
        node.intervalMs > MAX_CLICK_INTERVAL_MS
      )
        return at(`set an interval of at most ${MAX_CLICK_INTERVAL_MS} ms.`);
      if (
        !Number.isInteger(node.x) ||
        !Number.isInteger(node.y) ||
        Math.abs(node.x) > MAX_COORDINATE ||
        Math.abs(node.y) > MAX_COORDINATE
      )
        return at(`keep coordinates within ±${MAX_COORDINATE}.`);
      return null;
    case "keyPress":
      if (node.combo.trim() === "") return at("choose a key or combination.");
      if (
        !Number.isInteger(node.holdMs) ||
        node.holdMs < 0 ||
        node.holdMs > MAX_KEY_HOLD_MS
      )
        return at(`set a hold of at most ${MAX_KEY_HOLD_MS} ms.`);
      if (
        !Number.isInteger(node.count) ||
        node.count < 1 ||
        node.count > MAX_KEY_COUNT
      )
        return at(`set a repeat count from 1 to ${MAX_KEY_COUNT}.`);
      if (
        !Number.isInteger(node.intervalMs) ||
        node.intervalMs < 0 ||
        node.intervalMs > MAX_KEY_INTERVAL_MS
      )
        return at(`set an interval of at most ${MAX_KEY_INTERVAL_MS} ms.`);
      return null;
    case "delay":
      if (
        !Number.isInteger(node.durationMs) ||
        node.durationMs < 0 ||
        node.durationMs > MAX_NODE_DELAY_MS
      )
        return at(`set a delay of at most ${MAX_NODE_DELAY_MS} ms.`);
      return null;
    case "runMacro":
      if (node.macroId.trim() === "") return at("choose a saved macro.");
      if (macroIds && !macroIds.has(node.macroId))
        return at(
          "the macro it refers to is no longer saved. Choose another macro.",
        );
      if (
        !Number.isInteger(node.repeatCount) ||
        node.repeatCount < 1 ||
        node.repeatCount > MAX_REPEAT
      )
        return at(`set a repeat count from 1 to ${MAX_REPEAT}.`);
      if (
        !Number.isFinite(node.speed) ||
        node.speed < MIN_SPEED ||
        node.speed > MAX_SPEED
      )
        return at(`set a speed from ${MIN_SPEED}× to ${MAX_SPEED}×.`);
      return null;
    case "setVariable": {
      if (node.name.trim() === "")
        return at("choose a variable to store the value in.");
      const variable = vars.get(node.name);
      if (!variable) return at(`the variable "${node.name}" is not declared.`);
      const valueProblem = checkValue(node.value);
      if (valueProblem) return at(valueProblem);
      if (node.value.type !== variable.kind)
        return at(
          `the value is a ${node.value.type}, but "${node.name}" is a ${variable.kind}.`,
        );
      return null;
    }
    case "incrementVariable": {
      if (node.name.trim() === "")
        return at("choose a Number variable to add to.");
      const variable = vars.get(node.name);
      if (!variable) return at(`the variable "${node.name}" is not declared.`);
      if (variable.kind !== "number")
        return at(
          `"${node.name}" is not a number, so it cannot be incremented.`,
        );
      if (!Number.isFinite(node.by))
        return at("the increment must be a finite number.");
      return null;
    }
    case "condition":
      return validateCondition(node, node.condition, vars);
    case "loop":
      if (node.mode.type === "count") {
        if (
          !Number.isInteger(node.mode.count) ||
          node.mode.count < 0 ||
          node.mode.count > MAX_LOOP_COUNT
        )
          return at(`set a loop count from 0 to ${MAX_LOOP_COUNT}.`);
        return null;
      }
      return validateCondition(node, node.mode.condition, vars);
  }
}

/// Editor-side node: configuration plus the presentation data the canvas needs.
/// Kept separate from the stored shape so moving a node cannot touch its config.
export interface EditorNode {
  id: string;
  kind: WorkflowNodeKind;
  label: string;
  position: WorkflowPosition;
}

/// Reads stored nodes into the editor, putting unpositioned nodes in a column.
export function toEditorNodes(doc: WorkflowDocument): EditorNode[] {
  return doc.nodes.map((node, index) => {
    const { id, label, position, ...kind } = node;
    return {
      id,
      kind: kind as WorkflowNodeKind,
      label: label ?? "",
      position: position ?? {
        x: 80 + index * 220,
        y: 160 + (index % 2) * 120,
      },
    };
  });
}

/// Stored node from the editor's shape. An empty label is omitted from the file.
export function toStoredNode(node: EditorNode): WorkflowNode {
  const label = node.label.trim();
  return {
    id: node.id,
    ...node.kind,
    ...(label === "" ? {} : { label }),
    position: node.position,
  };
}

/// Builds the document sent to save, validate and run.
export function toWorkflowDocument(
  meta: { id: string; createdAt: string; modifiedAt: string },
  name: string,
  nodes: EditorNode[],
  edges: WorkflowEdge[],
  viewport?: { x: number; y: number; zoom: number },
  variables: WorkflowVariable[] = [],
): WorkflowDocument {
  return {
    schemaVersion: 2,
    id: meta.id,
    name,
    createdAt: meta.createdAt,
    modifiedAt: meta.modifiedAt,
    variables,
    nodes: nodes.map(toStoredNode),
    edges,
    ...(viewport ? { viewport } : {}),
  };
}

/// Stable-enough unique node id for the editor. Letters, digits and dashes only,
/// so it also passes the backend's id rule.
export function newNodeId(existing: ReadonlySet<string>): string {
  const base = `n-${Date.now().toString(36)}`;
  for (let n = 0; ; n++) {
    const candidate = `${base}-${n.toString(36)}`;
    if (!existing.has(candidate)) return candidate;
  }
}

/// First spot in a 240×144 grid that no existing node overlaps, so dropping in
/// several nodes in a row cannot stack them on top of each other.
export function freeNodePosition(nodes: EditorNode[]): {
  x: number;
  y: number;
} {
  const width = 240;
  const height = 144;
  const clear = (spot: { x: number; y: number }) =>
    nodes.every(
      (node) =>
        Math.abs(node.position.x - spot.x) >= width ||
        Math.abs(node.position.y - spot.y) >= height,
    );
  for (let row = 0; row < 24; row++) {
    for (let column = 0; column < 6; column++) {
      const spot = { x: 80 + column * width, y: 300 + row * height };
      if (clear(spot)) return spot;
    }
  }
  return { x: 80, y: 300 + nodes.length * height };
}

/// Turns any backend validation error into a problem with an optional node id.
export function asWorkflowProblem(error: unknown): WorkflowProblem {
  if (typeof error === "string") return { message: error };
  if (error instanceof Error) return { message: error.message };
  if (error && typeof error === "object") {
    const value = error as { message?: unknown; nodeId?: unknown };
    if (typeof value.message === "string") {
      return {
        message: value.message,
        ...(typeof value.nodeId === "string" ? { nodeId: value.nodeId } : {}),
      };
    }
  }
  return { message: "Something went wrong." };
}

/// Stable-enough unique edge id. Quote the endpoints so the id stays unique without
/// containing characters the backend rejects.
export function newEdgeId(
  source: string,
  target: string,
  existing: ReadonlySet<string>,
  sourcePort: WorkflowPort = "next",
  targetPort: WorkflowPort = "next",
): string {
  const base = `e-${source}--${sourcePort}--${target}--${targetPort}`;
  if (!existing.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}--${n}`;
    if (!existing.has(candidate)) return candidate;
  }
}
