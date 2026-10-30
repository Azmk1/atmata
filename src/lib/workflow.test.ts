import { describe, expect, it } from "vitest";
import {
  asWorkflowProblem,
  defaultKind,
  describeNode,
  freeNodePosition,
  MAX_NODE_DELAY_MS,
  MAX_NODES,
  newNodeId,
  nodeTitle,
  toEditorNodes,
  toWorkflowDocument,
  validateWorkflow,
} from "./workflow";
import type { WorkflowDocument, WorkflowNode } from "./types";
import { templateDocument, WORKFLOW_TEMPLATES } from "./workflowTemplates";

const noMacros = new Set<string>();

function docWith(
  nodes: WorkflowNode[],
  edges: WorkflowDocument["edges"] = [],
): WorkflowDocument {
  return {
    schemaVersion: 1,
    id: "w-1-abc",
    name: "Daily",
    createdAt: "2026-10-27T09:41:07Z",
    modifiedAt: "2026-10-27T09:41:07Z",
    nodes,
    edges,
  };
}

function chain(middle: WorkflowNode[]): WorkflowDocument {
  const nodes: WorkflowNode[] = [
    { id: "start-1", type: "start" },
    ...middle,
    { id: "end-1", type: "end" },
  ];
  const edges = nodes.slice(0, -1).map((node, index) => ({
    id: `e-${index}`,
    source: node.id,
    target: nodes[index + 1].id,
  }));
  return docWith(nodes, edges);
}

function delayNode(id = "n-delay", ms = 50): WorkflowNode {
  return { id, type: "delay", durationMs: ms };
}

describe("workflow descriptions", () => {
  it("describes each node type", () => {
    expect(describeNode({ type: "start" })).toBe("Start");
    expect(describeNode({ type: "end" })).toBe("End");
    expect(
      describeNode({
        type: "mouseClick",
        button: "right",
        x: 400,
        y: 300,
        count: 1,
        intervalMs: 0,
      }),
    ).toBe("Click right at 400, 300");
    expect(
      describeNode({
        type: "mouseClick",
        button: "left",
        x: 1,
        y: 2,
        count: 3,
        intervalMs: 0,
      }),
    ).toBe("Click left 3 times at 1, 2");
    expect(
      describeNode({
        type: "keyPress",
        combo: "Ctrl+Shift+H",
        holdMs: 0,
        count: 1,
        intervalMs: 0,
      }),
    ).toBe("Press Ctrl+Shift+H");
    expect(describeNode({ type: "delay", durationMs: 500 })).toBe(
      "Wait 500 ms",
    );
    expect(
      describeNode({
        type: "runMacro",
        macroId: "m-1-abc",
        repeatCount: 1,
        speed: 1,
      }),
    ).toBe("Run a saved macro");
  });

  it("prefers the user label over the generated description", () => {
    const node: WorkflowNode = {
      ...delayNode(),
      label: "Let the dialog open",
    };
    expect(nodeTitle(node)).toBe("Let the dialog open");
    expect(nodeTitle({ ...delayNode(), label: "   " })).toBe("Wait 50 ms");
  });
});

describe("workflow validation", () => {
  it("accepts a Start → End workflow with nothing in between", () => {
    const doc = docWith(
      [
        { id: "start-1", type: "start" },
        { id: "end-1", type: "end" },
      ],
      [{ id: "e-1", source: "start-1", target: "end-1" }],
    );
    expect(validateWorkflow(doc, noMacros)).toBeNull();
  });

  it("accepts a linear chain of supported nodes", () => {
    const doc = chain([
      delayNode(),
      {
        id: "n-click",
        type: "mouseClick",
        button: "left",
        x: 100,
        y: 200,
        count: 2,
        intervalMs: 80,
      },
      {
        id: "n-key",
        type: "keyPress",
        combo: "E",
        holdMs: 40,
        count: 1,
        intervalMs: 0,
      },
    ]);
    expect(validateWorkflow(doc, noMacros)).toBeNull();
  });

  it("asks for a name", () => {
    const doc = { ...chain([delayNode()]), name: "  " };
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "Give the workflow a name",
    );
  });

  it("rejects a missing Start or End", () => {
    const noStart = chain([delayNode()]);
    noStart.nodes = noStart.nodes.filter((n) => n.type !== "start");
    expect(validateWorkflow(noStart, noMacros)?.message).toContain(
      "Add a Start node",
    );

    const noEnd = chain([delayNode()]);
    noEnd.nodes = noEnd.nodes.filter((n) => n.type !== "end");
    expect(validateWorkflow(noEnd, noMacros)?.message).toContain(
      "Add an End node",
    );
  });

  it("rejects multiple Start nodes", () => {
    const doc = chain([delayNode()]);
    doc.nodes.push({ id: "start-2", type: "start" });
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "only one Start",
    );
  });

  it("rejects a second unnamed output on the Start node", () => {
    const doc = chain([delayNode()]);
    doc.nodes.push(delayNode("n-extra"));
    doc.edges.push({ id: "e-x", source: "start-1", target: "n-extra" });
    doc.edges.push({ id: "e-y", source: "n-extra", target: "end-1" });
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "Start node needs exactly one Next",
    );
  });

  it("rejects a disconnected node with its id", () => {
    const doc = chain([delayNode()]);
    doc.nodes.push(delayNode("n-orphan"));
    const problem = validateWorkflow(doc, noMacros);
    expect(problem?.nodeId).toBe("n-orphan");
    expect(problem?.message).toContain("not connected");
  });

  it("rejects a self connection", () => {
    const doc = chain([delayNode()]);
    doc.edges.push({ id: "e-self", source: "n-delay", target: "n-delay" });
    const problem = validateWorkflow(doc, noMacros);
    expect(problem?.message).toContain("connected to itself");
    expect(problem?.nodeId).toBe("n-delay");
  });

  it("rejects a Run Macro node with no macro chosen", () => {
    const doc = chain([
      {
        id: "n-macro",
        type: "runMacro",
        macroId: "",
        repeatCount: 1,
        speed: 1,
      },
    ]);
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "choose a saved macro",
    );
  });

  it("rejects a Run Macro node whose macro is gone", () => {
    const doc = chain([
      {
        id: "n-macro",
        type: "runMacro",
        macroId: "m-1-gone",
        repeatCount: 1,
        speed: 1,
      },
    ]);
    const problem = validateWorkflow(doc, noMacros);
    expect(problem?.nodeId).toBe("n-macro");
    expect(problem?.message).toContain("no longer saved");
  });

  it("can skip the macro-existence check for a draft", () => {
    const doc = chain([
      {
        id: "n-macro",
        type: "runMacro",
        macroId: "m-1-gone",
        repeatCount: 1,
        speed: 1,
      },
    ]);
    expect(
      validateWorkflow(doc, noMacros, { requireMacros: false }),
    ).toBeNull();
  });

  it("rejects out-of-range node configuration", () => {
    const doc = chain([
      {
        id: "n-click",
        type: "mouseClick",
        button: "left",
        x: 2_000_000,
        y: 0,
        count: 1,
        intervalMs: 0,
      },
    ]);
    expect(validateWorkflow(doc, noMacros)?.message).toContain("coordinates");

    expect(
      validateWorkflow(
        chain([delayNode("n-long", MAX_NODE_DELAY_MS + 1)]),
        noMacros,
      )?.message,
    ).toContain("at most");
  });

  it("rejects a workflow over the node limit", () => {
    const extra: WorkflowNode[] = Array.from({ length: MAX_NODES }, (_, i) =>
      delayNode(`n-${i}`),
    );
    const edgeList: WorkflowDocument["edges"] = [];
    const doc = docWith(
      [
        { id: "start-1", type: "start" },
        ...extra,
        { id: "end-1", type: "end" },
      ],
      edgeList,
    );
    expect(validateWorkflow(doc, noMacros)?.message).toContain("more than the");
  });

  it("reports a malformed backend error with its node id", () => {
    expect(asWorkflowProblem("plain message")).toEqual({
      message: "plain message",
    });
    expect(
      asWorkflowProblem({ message: "Node failed", nodeId: "n-2" }),
    ).toEqual({ message: "Node failed", nodeId: "n-2" });
    expect(asWorkflowProblem({})).toEqual({ message: "Something went wrong." });
  });
});

describe("workflow documents", () => {
  it("round-trips stored nodes and positions", () => {
    const doc = chain([delayNode()]);
    doc.nodes[1].position = { x: 240, y: 160 };
    const editor = toEditorNodes(doc);
    expect(editor[1].kind).toEqual({ type: "delay", durationMs: 50 });
    expect(editor[1].position).toEqual({ x: 240, y: 160 });
    expect(editor[0].position).toEqual({ x: 80, y: 160 });

    const rebuilt = toWorkflowDocument(doc, doc.name, editor, doc.edges);
    expect(rebuilt.nodes[1]).toEqual(doc.nodes[1]);
    expect(rebuilt.edges).toEqual(doc.edges);
  });

  it("omits blank labels from the stored document", () => {
    const doc = chain([{ ...delayNode(), label: "  " }]);
    const rebuilt = toWorkflowDocument(
      doc,
      "Daily",
      toEditorNodes(doc),
      doc.edges,
    );
    expect("label" in rebuilt.nodes[1]).toBe(false);
  });

  it("generates node ids the backend accepts", () => {
    const first = newNodeId(new Set());
    const second = newNodeId(new Set([first]));
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
  });

  it("places new nodes where they cannot cover the defaults", () => {
    // A brand-new workflow already has Start and End at these positions; adding a
    // node on top of either one makes the canvas look broken.
    const start = { id: "start-1", kind: defaultKind("start"), label: "" };
    const end = { id: "end-1", kind: defaultKind("end"), label: "" };
    const nodes = [
      { ...start, position: { x: 80, y: 160 } },
      { ...end, position: { x: 560, y: 160 } },
    ];
    const first = freeNodePosition(nodes);
    for (const node of nodes) {
      expect(Math.abs(node.position.x - first.x)).toBeGreaterThanOrEqual(240);
    }

    const second = freeNodePosition([
      ...nodes,
      { ...start, id: "n-1", position: first },
    ]);
    expect(second).not.toEqual(first);
  });
});

describe("workflow templates", () => {
  it("ships four valid schema-2 templates with unique node ids", () => {
    expect(WORKFLOW_TEMPLATES).toHaveLength(4);
    for (const template of WORKFLOW_TEMPLATES) {
      const doc = templateDocument(
        template,
        "w-new-template",
        "2026-10-29T00:00:00Z",
      );
      expect(doc.schemaVersion).toBe(2);
      expect(new Set(doc.nodes.map((node) => node.id)).size).toBe(
        doc.nodes.length,
      );
      expect(validateWorkflow(doc, noMacros)).toBeNull();
      expect(doc.nodes.some((node) => node.type === "start")).toBe(true);
      expect(doc.nodes.filter((node) => node.type === "end")).toHaveLength(1);
    }
  });

  it("builds fresh typed variables and bounded loop defaults", () => {
    const click = WORKFLOW_TEMPLATES.find(
      (entry) => entry.id === "click-loop",
    )!;
    const clickDoc = templateDocument(click, "w-click", "2026-10-29T00:00:00Z");
    expect(clickDoc.nodes.find((node) => node.type === "loop")).toMatchObject({
      mode: { type: "count", count: 5 },
    });

    const counter = WORKFLOW_TEMPLATES.find(
      (entry) => entry.id === "counter-repetition",
    )!;
    const counterDoc = templateDocument(
      counter,
      "w-counter",
      "2026-10-29T00:00:00Z",
    );
    expect(counterDoc.variables).toEqual([
      {
        name: "counter",
        kind: "number",
        initial: { type: "number", value: 0 },
      },
    ]);
    expect(
      counterDoc.nodes.some((node) => node.type === "incrementVariable"),
    ).toBe(true);
    expect(counterDoc.edges.some((edge) => edge.targetPort === "body")).toBe(
      true,
    );
  });
});

describe("workflow v2 programs", () => {
  function program(): WorkflowDocument {
    return {
      schemaVersion: 2,
      id: "w-program",
      name: "Program",
      createdAt: "2026-10-29T00:00:00Z",
      modifiedAt: "2026-10-29T00:00:00Z",
      variables: [
        {
          name: "counter",
          kind: "number",
          initial: { type: "number", value: 0 },
        },
        {
          name: "enabled",
          kind: "boolean",
          initial: { type: "boolean", value: true },
        },
      ],
      nodes: [
        { id: "start-1", type: "start" },
        {
          id: "n-set",
          type: "setVariable",
          name: "counter",
          value: { type: "number", value: 1 },
        },
        { id: "n-inc", type: "incrementVariable", name: "counter", by: 1 },
        {
          id: "n-if",
          type: "condition",
          condition: {
            left: { source: "variable", name: "counter" },
            op: "lt",
            right: { source: "literal", value: { type: "number", value: 3 } },
          },
        },
        {
          id: "n-loop",
          type: "loop",
          mode: { type: "count", count: 3 },
        },
        { id: "n-yes", type: "delay", durationMs: 1 },
        { id: "n-no", type: "delay", durationMs: 1 },
        { id: "n-join", type: "delay", durationMs: 1 },
        { id: "end-1", type: "end" },
      ],
      edges: [
        { id: "e-1", source: "start-1", target: "n-set" },
        { id: "e-2", source: "n-set", target: "n-inc" },
        { id: "e-3", source: "n-inc", target: "n-if" },
        {
          id: "e-4",
          source: "n-if",
          sourcePort: "true",
          target: "n-loop",
        },
        {
          id: "e-5",
          source: "n-if",
          sourcePort: "false",
          target: "n-no",
        },
        {
          id: "e-6",
          source: "n-loop",
          sourcePort: "body",
          target: "n-yes",
        },
        {
          id: "e-7",
          source: "n-loop",
          sourcePort: "exit",
          target: "n-join",
        },
        {
          id: "e-8",
          source: "n-yes",
          target: "n-loop",
          targetPort: "body",
        },
        { id: "e-9", source: "n-no", target: "n-join" },
        { id: "e-10", source: "n-join", target: "end-1" },
      ],
    };
  }

  it("accepts typed variables, branch ports and a counted loop", () => {
    expect(validateWorkflow(program(), noMacros)).toBeNull();
  });

  it("rejects a condition without both named outputs", () => {
    const doc = program();
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-5");
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "one True and one False",
    );
  });

  it("rejects an undeclared variable reference", () => {
    const doc = program();
    const set = doc.nodes.find((node) => node.id === "n-set");
    if (set?.type === "setVariable") set.name = "missing";
    expect(validateWorkflow(doc, noMacros)?.message).toContain("not declared");
  });

  it("asks for a variable instead of quoting an empty name", () => {
    const doc = program();
    const set = doc.nodes.find((node) => node.id === "n-set");
    if (set?.type === "setVariable") set.name = "";
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "choose a variable",
    );
  });

  it("rejects a type-mismatched condition", () => {
    const doc = program();
    const condition = doc.nodes.find((node) => node.id === "n-if");
    if (condition?.type === "condition")
      condition.condition = {
        left: { source: "variable", name: "counter" },
        op: "eq",
        right: { source: "literal", value: { type: "string", value: "one" } },
      };
    expect(validateWorkflow(doc, noMacros)?.message).toContain(
      "cannot compare",
    );
  });

  it("rejects a loop body with no back-edge", () => {
    const doc = program();
    doc.edges = doc.edges.filter((edge) => edge.id !== "e-8");
    expect(validateWorkflow(doc, noMacros)?.message).toContain("back-edge");
  });

  it("rejects a while loop count outside the limit", () => {
    const doc = program();
    const loop = doc.nodes.find((node) => node.id === "n-loop");
    if (loop?.type === "loop") loop.mode = { type: "count", count: 1001 };
    expect(validateWorkflow(doc, noMacros)?.message).toContain("loop count");
  });

  it("persists variables and named ports in a schema-2 document", () => {
    const doc = program();
    const rebuilt = toWorkflowDocument(
      doc,
      doc.name,
      toEditorNodes(doc),
      doc.edges,
      undefined,
      doc.variables,
    );
    expect(rebuilt.schemaVersion).toBe(2);
    expect(rebuilt.variables).toEqual(doc.variables);
    expect(rebuilt.edges[3].sourcePort).toBe("true");
    expect(rebuilt.edges[7].targetPort).toBe("body");
  });

  it("creates the new node kinds with usable defaults", () => {
    const variables = [
      {
        name: "counter",
        kind: "number" as const,
        initial: { type: "number" as const, value: 0 },
      },
    ];
    expect(defaultKind("setVariable", variables)).toMatchObject({
      type: "setVariable",
      name: "counter",
    });
    expect(defaultKind("incrementVariable", variables)).toMatchObject({
      type: "incrementVariable",
      name: "counter",
    });
    expect(defaultKind("condition", variables)).toMatchObject({
      type: "condition",
      condition: { left: { source: "variable", name: "counter" } },
    });
    expect(defaultKind("loop", variables)).toMatchObject({
      type: "loop",
      mode: { type: "while" },
    });
  });
});
