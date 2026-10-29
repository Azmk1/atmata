import type {
  MouseButton,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeKind,
  WorkflowNodeType,
  WorkflowPosition,
  WorkflowProblem,
} from "./types";

/**
 * Mirrors the limits in src-tauri/src/workflows/model.rs. The backend enforces them
 * again on save, validate and run; these constants let the editor explain a problem
 * before the user presses anything.
 */
export const MAX_NODES = 200;
export const MAX_EDGES = 400;
export const MAX_WORKFLOW_NAME_CHARS = 80;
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
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 8;
export const MAX_NODE_ID_CHARS = 64;

export const NODE_LABELS: Record<WorkflowNodeType, string> = {
  start: "Start",
  mouseClick: "Mouse Click",
  keyPress: "Key Press",
  delay: "Delay",
  runMacro: "Run Macro",
  end: "End",
};

const BUTTON_LABELS: Record<MouseButton, string> = {
  left: "Left",
  right: "Right",
  middle: "Middle",
};

/// Human-readable description of a node's configuration.
export function describeNode(kind: WorkflowNodeKind): string {
  switch (kind.type) {
    case "start":
      return "Start";
    case "end":
      return "End";
    case "mouseClick":
      return `${BUTTON_LABELS[kind.button]} click${
        kind.count > 1 ? ` ×${kind.count}` : ""
      } at ${kind.x}, ${kind.y}`;
    case "keyPress":
      return `Press ${kind.combo}${kind.count > 1 ? ` ×${kind.count}` : ""}`;
    case "delay":
      return `Wait ${kind.durationMs} ms`;
    case "runMacro":
      return `Run macro${
        kind.repeatCount > 1 || kind.speed !== 1
          ? ` ×${kind.repeatCount} at ${kind.speed}×`
          : ""
      }`;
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

/// Default configuration for a newly added node.
export function defaultKind(type: WorkflowNodeType): WorkflowNodeKind {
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
  const name = doc.name.trim();
  if (name === "")
    return { message: "Give the workflow a name before saving or running it." };
  if (name.length > MAX_WORKFLOW_NAME_CHARS)
    return {
      message: `Workflow name must be at most ${MAX_WORKFLOW_NAME_CHARS} characters.`,
    };
  if (doc.nodes.length > MAX_NODES)
    return {
      message: `This workflow has ${doc.nodes.length} nodes, more than the ${MAX_NODES} supported.`,
    };
  if (doc.edges.length > MAX_EDGES)
    return {
      message: `This workflow has ${doc.edges.length} connections, more than the ${MAX_EDGES} supported.`,
    };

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
    byId.set(node.id, node);
  }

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

  const pairs = new Set<string>();
  for (const edge of doc.edges) {
    if (edge.id === "" || edge.id.length > 64)
      return { message: "A connection has an invalid id." };
    if (!byId.has(edge.source))
      return {
        message: `A connection starts at "${edge.source}", which is not in this workflow.`,
      };
    if (!byId.has(edge.target))
      return {
        message: `A connection ends at "${edge.target}", which is not in this workflow.`,
      };
    if (edge.source === edge.target) {
      const node = byId.get(edge.source)!;
      return {
        message: `"${nodeTitle(node)}" is connected to itself.`,
        nodeId: node.id,
      };
    }
    const pair = `${edge.source}->${edge.target}`;
    if (pairs.has(pair))
      return { message: "Two connections join the same pair of nodes." };
    pairs.add(pair);
  }

  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  for (const edge of doc.edges) {
    outgoing.set(edge.source, (outgoing.get(edge.source) ?? 0) + 1);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  }

  for (const node of doc.nodes) {
    const inc = incoming.get(node.id) ?? 0;
    const out = outgoing.get(node.id) ?? 0;
    if (node.type === "start") {
      if (inc > 0)
        return {
          message: "The Start node cannot have an incoming connection.",
          nodeId: node.id,
        };
      if (out !== 1)
        return {
          message: `The Start node needs exactly one outgoing connection (has ${out}).`,
          nodeId: node.id,
        };
    } else if (node.type === "end") {
      if (out > 0)
        return {
          message: "The End node cannot have an outgoing connection.",
          nodeId: node.id,
        };
      if (inc !== 1)
        return {
          message: `The End node needs exactly one incoming connection (has ${inc}).`,
          nodeId: node.id,
        };
    } else {
      if (inc > 1 || out > 1)
        return {
          message: `"${nodeTitle(node)}" has ${inc} incoming and ${out} outgoing connections. Only a single linear path is supported.`,
          nodeId: node.id,
        };
      if (inc === 0 || out === 0)
        return {
          message: `"${nodeTitle(node)}" is not connected to the Start → End path.`,
          nodeId: node.id,
        };
    }
  }

  const next = new Map(doc.edges.map((e) => [e.source, e.target]));
  const seen = new Set<string>();
  let cursor: string | undefined = starts[0].id;
  while (cursor) {
    if (seen.has(cursor)) {
      const node = byId.get(cursor)!;
      return {
        message: `"${nodeTitle(node)}" is part of a loop. Loops are not supported.`,
        nodeId: node.id,
      };
    }
    seen.add(cursor);
    const target = next.get(cursor);
    if (!target) {
      const node = byId.get(cursor)!;
      return {
        message: `"${nodeTitle(node)}" has no outgoing connection, so the path never reaches End.`,
        nodeId: node.id,
      };
    }
    if (byId.get(target)?.type === "end") break;
    cursor = target;
  }

  // Per-node configuration, checked in path order so the first problem is the one
  // the user meets first when running.
  let totalDelay = 0;
  const ordered: string[] = [];
  {
    let walk: string | undefined = starts[0].id;
    while (walk) {
      ordered.push(walk);
      const target = next.get(walk);
      if (!target) break;
      if (byId.get(target)!.type === "end") {
        ordered.push(target);
        break;
      }
      walk = target;
    }
  }
  for (const id of ordered) {
    const node = byId.get(id)!;
    const problem = validateNodeConfig(node, requireMacros ? macroIds : null);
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

function validateNodeConfig(
  node: WorkflowNode,
  macroIds: ReadonlySet<string> | null,
): WorkflowProblem | null {
  const at = (detail: string): WorkflowProblem => ({
    message: `Node "${nodeTitle(node)}": ${detail}`,
    nodeId: node.id,
  });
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
): WorkflowDocument {
  return {
    schemaVersion: 1,
    id: meta.id,
    name,
    createdAt: meta.createdAt,
    modifiedAt: meta.modifiedAt,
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
): string {
  const base = `e-${source}--${target}`;
  if (!existing.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}--${n}`;
    if (!existing.has(candidate)) return candidate;
  }
}
