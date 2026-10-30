import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { WorkflowBuilderPage } from "./WorkflowBuilderPage";
import type {
  WorkflowDocument,
  WorkflowNode,
  WorkflowStatus,
  WorkflowSummary,
} from "../lib/types";

const mocks = vi.hoisted(() => ({
  workflowNew: vi.fn(),
  workflowList: vi.fn(),
  workflowLoad: vi.fn(),
  workflowSave: vi.fn(),
  workflowDelete: vi.fn(),
  workflowDuplicate: vi.fn(),
  workflowRename: vi.fn(),
  workflowExport: vi.fn(),
  workflowImport: vi.fn(),
  workflowValidate: vi.fn(),
  workflowRun: vi.fn(),
  workflowStop: vi.fn(),
  workflowPause: vi.fn(),
  workflowResume: vi.fn(),
  workflowStatus: vi.fn(),
  macroList: vi.fn(),
  canvasMounts: { count: 0 },
}));

vi.mock("../lib/api", () => ({
  api: mocks,
  errorMessage: (e: unknown) =>
    typeof e === "string" ? e : e instanceof Error ? e.message : "error",
  isTauri: () => true,
}));

// React Flow needs a real layout engine, which jsdom does not provide. The canvas is
// replaced by a small stand-in that exposes every callback the page uses.
vi.mock("../components/workflow/WorkflowCanvas", () => ({
  WorkflowCanvas: ({
    nodes,
    edges,
    activeNodeId,
    problemNodeId,
    onSelect,
    onConnect,
    onDeleteNode,
  }: {
    nodes: { id: string; kind: { type: string } }[];
    edges: { id: string }[];
    activeNodeId: string | null;
    problemNodeId: string | null;
    onSelect: (id: string) => void;
    onConnect: (source: string, target: string) => void;
    onDeleteNode: (id: string) => void;
  }) => {
    useEffect(() => {
      mocks.canvasMounts.count += 1;
    }, []);
    return (
      <div data-testid="mock-canvas">
        {nodes.map((node) => (
          <button
            key={node.id}
            type="button"
            data-testid={`mock-node-${node.id}`}
            data-kind={node.kind.type}
            data-active={node.id === activeNodeId ? "true" : undefined}
            onClick={() => onSelect(node.id)}
          >
            {node.id}
          </button>
        ))}
        <button
          type="button"
          data-testid="mock-connect"
          onClick={() => {
            const first = nodes.find((n) => n.kind.type === "start");
            const target = nodes.find((n) => n.kind.type === "delay");
            if (first && target) onConnect(first.id, target.id);
          }}
        />
        <button
          type="button"
          data-testid="mock-delete-delay"
          onClick={() => {
            const target = nodes.find((n) => n.kind.type === "delay");
            if (target) onDeleteNode(target.id);
          }}
        />
        <span data-testid="mock-edge-count">{edges.length}</span>
        <span data-testid="mock-problem">{problemNodeId ?? "none"}</span>
      </div>
    );
  },
}));

const idleStatus: WorkflowStatus = {
  state: "idle",
  workflowId: null,
  workflowName: null,
  progress: { index: 0, total: 0, completed: 0, nodeId: null },
  paused: false,
  message: null,
};

function newDoc(name = "Untitled workflow"): WorkflowDocument {
  return {
    schemaVersion: 1,
    id: "w-1-abcdef",
    name,
    createdAt: "2026-10-27T09:41:07Z",
    modifiedAt: "2026-10-27T09:41:07Z",
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      { id: "end-1", type: "end", position: { x: 560, y: 160 } },
    ],
    edges: [],
  };
}

function connectedDoc(): WorkflowDocument {
  const delay: WorkflowNode = {
    id: "n-delay",
    type: "delay",
    durationMs: 500,
    position: { x: 240, y: 160 },
  };
  return {
    ...newDoc("Connected"),
    nodes: [
      { id: "start-1", type: "start", position: { x: 80, y: 160 } },
      delay,
      { id: "end-1", type: "end", position: { x: 560, y: 160 } },
    ],
    edges: [
      { id: "e-1", source: "start-1", target: "n-delay" },
      { id: "e-2", source: "n-delay", target: "end-1" },
    ],
  };
}

function summary(doc: WorkflowDocument): WorkflowSummary {
  return {
    id: doc.id,
    name: doc.name,
    nodeCount: doc.nodes.length,
    modifiedAt: doc.modifiedAt,
  };
}

async function openNew() {
  render(<WorkflowBuilderPage />);
  fireEvent.click(await screen.findByTestId("wf-new"));
  await screen.findByTestId("mock-canvas");
}

describe("WorkflowBuilderPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canvasMounts.count = 0;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    mocks.workflowStatus.mockResolvedValue(idleStatus);
    mocks.workflowList.mockResolvedValue([]);
    mocks.macroList.mockResolvedValue([]);
    mocks.workflowNew.mockResolvedValue(newDoc());
    mocks.workflowLoad.mockResolvedValue(connectedDoc());
    mocks.workflowSave.mockResolvedValue(undefined);
    mocks.workflowRun.mockResolvedValue(undefined);
    mocks.workflowStop.mockResolvedValue(undefined);
    mocks.workflowPause.mockResolvedValue(true);
    mocks.workflowResume.mockResolvedValue(true);
    mocks.workflowDelete.mockResolvedValue(undefined);
    mocks.workflowDuplicate.mockResolvedValue(newDoc());
    mocks.workflowRename.mockResolvedValue(newDoc());
    mocks.workflowExport.mockResolvedValue("{}");
    mocks.workflowImport.mockResolvedValue(newDoc("Imported"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts with no workflow and creates one on New", async () => {
    render(<WorkflowBuilderPage />);
    expect(await screen.findByTestId("wf-no-workflow")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("wf-new"));
    await waitFor(() => expect(mocks.workflowNew).toHaveBeenCalledTimes(1));
    expect(await screen.findByTestId("mock-node-start-1")).toBeInTheDocument();
    expect(screen.getByTestId("wf-clean")).toBeInTheDocument();
  });

  it("adds a node from the palette, edits it, and saves a draft", async () => {
    await openNew();
    fireEvent.click(screen.getByTestId("wf-add-delay"));
    expect(await screen.findByTestId("wf-field-duration")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("wf-field-duration"), {
      target: { value: "1200" },
    });
    expect(screen.getByTestId("wf-dirty")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("wf-save"));
    await waitFor(() => expect(mocks.workflowSave).toHaveBeenCalledTimes(1));
    const sent = mocks.workflowSave.mock.calls[0][0] as WorkflowDocument;
    const delay = sent.nodes.find((node) => node.type === "delay");
    expect(delay).toMatchObject({ durationMs: 1200 });
    expect(await screen.findByTestId("wf-clean")).toBeInTheDocument();
  });

  it("connects two nodes and counts the edge", async () => {
    await openNew();
    fireEvent.click(screen.getByTestId("wf-add-delay"));
    expect(await screen.findByTestId("mock-edge-count")).toHaveTextContent("0");
    fireEvent.click(screen.getByTestId("mock-connect"));
    await waitFor(() =>
      expect(screen.getByTestId("mock-edge-count")).toHaveTextContent("1"),
    );
  });

  it("deletes a node from the canvas through the inspector", async () => {
    await openNew();
    fireEvent.click(screen.getByTestId("wf-add-delay"));
    const delay = await screen.findByTestId("wf-field-duration");
    expect(delay).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("wf-node-delete"));
    expect(await screen.findByTestId("wf-inspector-empty")).toBeInTheDocument();
    expect(screen.getByTestId("mock-edge-count")).toHaveTextContent("0");
  });

  it("remounts the canvas when a different workflow is opened", async () => {
    const second = { ...connectedDoc(), id: "w-2-fedcba", name: "Second" };
    mocks.workflowList.mockResolvedValue([
      summary(connectedDoc()),
      summary(second),
    ]);
    mocks.workflowLoad.mockImplementation((id: string) =>
      Promise.resolve(id === second.id ? second : connectedDoc()),
    );
    render(<WorkflowBuilderPage />);
    fireEvent.click(await screen.findByTestId("wf-open-Connected"));
    await screen.findByTestId("mock-node-n-delay");
    expect(mocks.canvasMounts.count).toBe(1);

    fireEvent.click(screen.getByTestId("wf-open-Second"));
    await waitFor(() =>
      expect(mocks.workflowLoad).toHaveBeenLastCalledWith(second.id),
    );
    await waitFor(() => expect(mocks.canvasMounts.count).toBe(2));
  });

  it("opens a saved workflow from the library", async () => {
    mocks.workflowList.mockResolvedValue([summary(connectedDoc())]);
    render(<WorkflowBuilderPage />);
    fireEvent.click(await screen.findByTestId("wf-open-Connected"));
    await waitFor(() =>
      expect(mocks.workflowLoad).toHaveBeenCalledWith("w-1-abcdef"),
    );
    expect(await screen.findByTestId("mock-node-n-delay")).toBeInTheDocument();
    expect(screen.getByTestId("wf-name")).toHaveValue("Connected");
  });

  it("shows a validation error on the offending node instead of running", async () => {
    await openNew();
    fireEvent.click(screen.getByTestId("wf-add-delay"));
    fireEvent.click(screen.getByTestId("wf-run"));
    const alert = await screen.findByTestId("wf-error");
    expect(alert).toHaveTextContent(
      "The Start node needs exactly one Next connection",
    );
    expect(screen.getByTestId("mock-problem")).toHaveTextContent("start-1");
    expect(mocks.workflowRun).not.toHaveBeenCalled();
  });

  it("shows a backend run error that names a node", async () => {
    mocks.workflowList.mockResolvedValue([summary(connectedDoc())]);
    mocks.workflowRun.mockRejectedValue({
      message: 'Node "Wait 500 ms": the macro could not be loaded.',
      nodeId: "n-delay",
    });
    render(<WorkflowBuilderPage />);
    fireEvent.click(await screen.findByTestId("wf-open-Connected"));
    await screen.findByTestId("mock-node-n-delay");
    fireEvent.click(screen.getByTestId("wf-run"));
    expect(await screen.findByTestId("wf-error")).toHaveTextContent(
      "could not be loaded",
    );
    expect(screen.getByTestId("mock-problem")).toHaveTextContent("n-delay");
  });

  it("shows the running state, highlights the active node and disables Run", async () => {
    mocks.workflowStatus.mockResolvedValue({
      state: "running",
      workflowId: "w-1-abcdef",
      workflowName: "Connected",
      progress: { index: 0, total: 1, completed: 0, nodeId: "start-1" },
      paused: false,
      message: null,
    });
    render(<WorkflowBuilderPage />);
    fireEvent.click(await screen.findByTestId("wf-new"));
    await waitFor(() =>
      expect(screen.getByTestId("wf-status")).toHaveTextContent("Running"),
    );
    await screen.findByTestId("mock-node-start-1");
    expect(screen.getByTestId("wf-active-node")).toHaveTextContent("Start");
    expect(screen.getByTestId("mock-node-start-1")).toHaveAttribute(
      "data-active",
      "true",
    );
    expect(screen.getByTestId("wf-run")).toBeDisabled();
    fireEvent.click(screen.getByTestId("wf-stop"));
    expect(mocks.workflowStop).toHaveBeenCalled();
  });

  it("pauses and resumes through the status controls", async () => {
    mocks.workflowList.mockResolvedValue([summary(connectedDoc())]);
    mocks.workflowStatus.mockResolvedValue({
      state: "running",
      workflowId: "w-1-abcdef",
      workflowName: "Connected",
      progress: { index: 0, total: 1, completed: 0, nodeId: "n-delay" },
      paused: true,
      message: null,
    });
    render(<WorkflowBuilderPage />);
    fireEvent.click(await screen.findByTestId("wf-open-Connected"));
    await waitFor(() =>
      expect(screen.getByTestId("wf-status")).toHaveTextContent("Paused"),
    );
    fireEvent.click(screen.getByTestId("wf-resume"));
    expect(mocks.workflowResume).toHaveBeenCalled();
  });

  it("reports a rejected import in the library", async () => {
    mocks.workflowImport.mockRejectedValue(
      "This is not a valid workflow file: EOF",
    );
    render(<WorkflowBuilderPage />);
    fireEvent.change(await screen.findByTestId("wf-import-json"), {
      target: { value: "{}" },
    });
    fireEvent.click(screen.getByTestId("wf-import-paste"));
    expect(await screen.findByTestId("wf-library-error")).toHaveTextContent(
      "not a valid workflow file",
    );
  });

  it("adds a typed variable, keeps its input focused and uses it in a node", async () => {
    await openNew();
    fireEvent.click(screen.getByTestId("wf-add-variable-number"));
    const name = await screen.findByTestId("wf-variable-name-0");
    name.focus();
    fireEvent.change(name, { target: { value: "attempts" } });
    expect(screen.getByTestId("wf-variable-name-0")).toHaveFocus();
    expect(screen.getByTestId("wf-variable-name-0")).toHaveValue("attempts");
    fireEvent.change(screen.getByTestId("wf-variable-value-0"), {
      target: { value: "4" },
    });

    fireEvent.click(screen.getByTestId("wf-add-setVariable"));
    expect(await screen.findByTestId("wf-field-variable")).toHaveValue(
      "attempts",
    );
    fireEvent.change(screen.getByTestId("wf-field-value"), {
      target: { value: "7" },
    });

    fireEvent.click(screen.getByTestId("wf-save"));
    await waitFor(() => expect(mocks.workflowSave).toHaveBeenCalledTimes(1));
    const sent = mocks.workflowSave.mock.calls[0][0] as WorkflowDocument;
    expect(sent.schemaVersion).toBe(2);
    expect(sent.variables).toEqual([
      {
        name: "attempts",
        kind: "number",
        initial: { type: "number", value: 4 },
      },
    ]);
    expect(
      sent.nodes.find((node) => node.type === "setVariable"),
    ).toMatchObject({
      name: "attempts",
      value: { type: "number", value: 7 },
    });
  });

  it("edits a condition and a loop with the new node kinds", async () => {
    await openNew();
    fireEvent.click(screen.getByTestId("wf-add-variable-boolean"));
    fireEvent.change(screen.getByTestId("wf-variable-name-0"), {
      target: { value: "enabled" },
    });
    fireEvent.click(screen.getByTestId("wf-add-variable-boolean"));
    fireEvent.change(screen.getByTestId("wf-variable-name-1"), {
      target: { value: "armed" },
    });

    fireEvent.click(screen.getByTestId("wf-add-condition"));
    expect(await screen.findByTestId("wf-field-cond-left")).toHaveValue(
      "enabled",
    );
    expect(screen.getByTestId("wf-field-cond-op")).toHaveValue("isTrue");
    expect(screen.queryByTestId("wf-field-cond-right")).toBeNull();
    fireEvent.change(screen.getByTestId("wf-field-cond-op"), {
      target: { value: "eq" },
    });
    expect(screen.getByTestId("wf-field-cond-right")).toHaveValue("false");
    fireEvent.change(screen.getByTestId("wf-field-cond-right-source"), {
      target: { value: "armed" },
    });
    expect(screen.getByTestId("wf-field-cond-right-source")).toHaveValue(
      "armed",
    );
    expect(screen.queryByTestId("wf-field-cond-right")).toBeNull();

    fireEvent.click(screen.getByTestId("wf-add-loop"));
    expect(await screen.findByTestId("wf-field-loop-mode")).toHaveValue(
      "while",
    );
    fireEvent.change(screen.getByTestId("wf-field-loop-mode"), {
      target: { value: "count" },
    });
    fireEvent.change(screen.getByTestId("wf-field-loop-count"), {
      target: { value: "2" },
    });

    fireEvent.click(screen.getByTestId("wf-save"));
    await waitFor(() => expect(mocks.workflowSave).toHaveBeenCalledTimes(1));
    const sent = mocks.workflowSave.mock.calls[0][0] as WorkflowDocument;
    expect(sent.nodes.find((node) => node.type === "condition")).toMatchObject({
      condition: {
        left: { source: "variable", name: "enabled" },
        op: "eq",
        right: { source: "variable", name: "armed" },
      },
    });
    expect(sent.nodes.find((node) => node.type === "loop")).toMatchObject({
      mode: { type: "count", count: 2 },
    });
  });

  it("shows live variable values and the bounded trace from the runner", async () => {
    mocks.workflowStatus.mockResolvedValue({
      state: "completed",
      workflowId: "w-1-abcdef",
      workflowName: "Program",
      progress: {
        index: 3,
        total: 3,
        completed: 3,
        nodeId: null,
        step: 4,
        maxSteps: 100000,
        elapsedMs: 1250,
        variables: { counter: { type: "number", value: 2 } },
        trace: [
          {
            step: 1,
            nodeId: "n-set",
            title: "Set counter",
            action: "setVariable",
            event: "completed",
          },
        ],
      },
      paused: false,
      message: null,
    });
    render(<WorkflowBuilderPage />);
    expect(await screen.findByTestId("wf-live-variables")).toHaveTextContent(
      "counter = 2",
    );
    expect(screen.getByTestId("wf-step")).toHaveTextContent("4");
    expect(screen.getByText("Execution trace (1)")).toBeInTheDocument();
    expect(screen.getByText("1 · setVariable · completed")).toBeInTheDocument();
  });

  it("asks before discarding unsaved changes when creating another workflow", async () => {
    await openNew();
    fireEvent.change(screen.getByTestId("wf-name"), {
      target: { value: "Renamed" },
    });
    fireEvent.click(screen.getByTestId("wf-new"));
    await waitFor(() => expect(window.confirm).toHaveBeenCalled());
    expect(mocks.workflowNew).toHaveBeenCalledTimes(2);
  });
});
