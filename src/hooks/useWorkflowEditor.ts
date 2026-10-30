import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import {
  templateDocument,
  type WorkflowTemplate,
} from "../lib/workflowTemplates";
import {
  asWorkflowProblem,
  defaultKind,
  freeNodePosition,
  newNodeId,
  newEdgeId,
  toEditorNodes,
  toWorkflowDocument,
  validateWorkflow,
  type EditorNode,
} from "../lib/workflow";
import { useWorkflowStatus } from "./useClickerStatus";
import type {
  MacroSummary,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowIssue,
  WorkflowNodeKind,
  WorkflowNodeType,
  WorkflowPort,
  WorkflowPosition,
  WorkflowProblem,
  WorkflowSummary,
  WorkflowVariable,
  WorkflowVariableType,
  WorkflowViewport,
} from "../lib/types";

export interface WorkflowMeta {
  id: string;
  createdAt: string;
  modifiedAt: string;
}

interface EditorSnapshot {
  name: string;
  nodes: EditorNode[];
  edges: WorkflowEdge[];
  variables: WorkflowVariable[];
  selected: string | null;
}

interface HistoryState {
  past: EditorSnapshot[];
  future: EditorSnapshot[];
}

/// Enough to undo a long editing session without letting a drag or a held key
/// grow memory without bound. Runtime state is never part of a snapshot.
const HISTORY_LIMIT = 100;

/// What the canvas and the dirty check both use. Rounding the positions keeps a
/// sub-pixel drag from marking an untouched workflow as unsaved.
function snapshot(
  name: string,
  nodes: EditorNode[],
  edges: WorkflowEdge[],
  variables: WorkflowVariable[],
): string {
  return JSON.stringify({
    name,
    variables,
    nodes: nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      label: node.label.trim(),
      position: {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
      },
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourcePort: e.sourcePort ?? "next",
      targetPort: e.targetPort ?? "next",
    })),
  });
}

/// All editor state and every action that talks to the backend.
///
/// The editor is deliberately ordinary React state: the canvas is a projection of
/// it, and execution runs in Rust. Nothing here uses a timer to drive a workflow.
export function useWorkflowEditor() {
  const [library, setLibrary] = useState<WorkflowSummary[]>([]);
  const [macros, setMacros] = useState<MacroSummary[]>([]);
  const [meta, setMeta] = useState<WorkflowMeta | null>(null);
  const [name, setNameState] = useState("Untitled workflow");
  const [nodes, setNodes] = useState<EditorNode[]>([]);
  const [edges, setEdges] = useState<WorkflowEdge[]>([]);
  const [variables, setVariables] = useState<WorkflowVariable[]>([]);
  const [viewport, setViewportState] = useState<WorkflowViewport | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<WorkflowProblem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wake, setWake] = useState(0);
  const [history, setHistory] = useState<HistoryState>({
    past: [],
    future: [],
  });
  const [issues, setIssues] = useState<WorkflowIssue[] | null>(null);
  const [issuesChecking, setIssuesChecking] = useState(false);
  const [issuesError, setIssuesError] = useState<string | null>(null);
  const checkSequence = useRef(0);
  const moveGroup = useRef<string | null>(null);

  const status = useWorkflowStatus(wake);
  const running = status.state === "running" || status.state === "stopping";
  const simulating = status.mode === "simulation";
  const dirty =
    meta !== null && saved !== snapshot(name, nodes, edges, variables);
  const problemNodeId = error?.nodeId ?? null;

  const refreshLibrary = useCallback(async () => {
    try {
      setLibrary(await api.workflowList());
    } catch (e) {
      setError(asWorkflowProblem(e));
    }
  }, []);

  const refreshMacros = useCallback(async () => {
    try {
      setMacros(await api.macroList());
    } catch {
      // The macro list is only needed by the Run Macro inspector. A failure here
      // must not block building a workflow made of clicks, keys and delays.
      setMacros([]);
    }
  }, []);

  useEffect(() => {
    void refreshLibrary();
    void refreshMacros();
  }, [refreshLibrary, refreshMacros]);

  const macroIds = new Set(macros.map((m) => m.id));

  const currentSnapshot = (): EditorSnapshot => ({
    name,
    nodes,
    edges,
    variables,
    selected,
  });

  const recordHistory = () => {
    const entry = currentSnapshot();
    setHistory((previous) => ({
      past: [...previous.past, entry].slice(-HISTORY_LIMIT),
      future: [],
    }));
  };

  const restoreSnapshot = (entry: EditorSnapshot) => {
    setNameState(entry.name);
    setNodes(entry.nodes);
    setEdges(entry.edges);
    setVariables(entry.variables);
    setSelected(
      entry.selected !== null &&
        entry.nodes.some((node) => node.id === entry.selected)
        ? entry.selected
        : null,
    );
    setError(null);
  };

  const undo = () => {
    if (running || busy || history.past.length === 0) return;
    const previous = history.past[history.past.length - 1];
    const current = currentSnapshot();
    restoreSnapshot(previous);
    setHistory({
      past: history.past.slice(0, -1),
      future: [current, ...history.future].slice(0, HISTORY_LIMIT),
    });
  };

  const redo = () => {
    if (running || busy || history.future.length === 0) return;
    const next = history.future[0];
    const current = currentSnapshot();
    restoreSnapshot(next);
    setHistory({
      past: [...history.past, current].slice(-HISTORY_LIMIT),
      future: history.future.slice(1),
    });
  };

  const updateName = (next: string) => {
    if (next === name) return;
    recordHistory();
    setNameState(next);
    setError(null);
  };

  const applyDocument = (doc: WorkflowDocument) => {
    const nextNodes = toEditorNodes(doc);
    setMeta({
      id: doc.id,
      createdAt: doc.createdAt,
      modifiedAt: doc.modifiedAt,
    });
    setNameState(doc.name);
    setNodes(nextNodes);
    setEdges(doc.edges);
    setVariables(doc.variables ?? []);
    setViewportState(doc.viewport ?? null);
    setSelected(null);
    setSaved(snapshot(doc.name, nextNodes, doc.edges, doc.variables ?? []));
    setHistory({ past: [], future: [] });
    moveGroup.current = null;
    setIssues(null);
    setIssuesError(null);
    setError(null);
  };

  const buildDocument = (): WorkflowDocument | null => {
    if (!meta) return null;
    return toWorkflowDocument(
      meta,
      name,
      nodes,
      edges,
      viewport ?? undefined,
      variables,
    );
  };

  // Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Ctrl+Y) edit the graph, not text fields.
  // Native undo stays available while the user is typing in an input.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']"))
        return;
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
      } else if (key === "y") {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  // Advisory issue check. It is debounced so dragging a node or typing a number
  // does not rebuild and revalidate the whole graph on every frame/keystroke.
  useEffect(() => {
    if (!meta || running || busy) {
      setIssues(null);
      setIssuesChecking(false);
      return;
    }
    const sequence = ++checkSequence.current;
    setIssuesChecking(true);
    setIssuesError(null);
    const timer = window.setTimeout(() => {
      const doc = toWorkflowDocument(
        meta,
        name,
        nodes,
        edges,
        undefined,
        variables,
      );
      void api
        .workflowCheck(doc)
        .then((issue) => {
          if (sequence !== checkSequence.current) return;
          setIssues(issue ? [issue] : []);
        })
        .catch((e) => {
          if (sequence !== checkSequence.current) return;
          setIssues(null);
          setIssuesError(asWorkflowProblem(e).message);
        })
        .finally(() => {
          if (sequence === checkSequence.current) setIssuesChecking(false);
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [meta, name, nodes, edges, variables, running, busy]);

  /** Asks before throwing away unsaved editor changes. */
  const confirmReplace = (what: string): boolean => {
    if (!dirty) return true;
    return window.confirm(
      `You have unsaved changes to "${name}". ${what} and lose them?`,
    );
  };

  const createNew = async () => {
    if (!confirmReplace("Create a new workflow")) return;
    setError(null);
    setNotice(null);
    try {
      const doc = await api.workflowNew("Untitled workflow");
      applyDocument(doc);
      // `workflow_new` only mints a document in memory. Until Save writes it, the
      // editor must not claim it is saved.
      setSaved(null);
      setNotice("New workflow. Add nodes, connect them, then save.");
    } catch (e) {
      setError(asWorkflowProblem(e));
    }
  };

  const open = async (id: string) => {
    if (!confirmReplace("Open another workflow")) return;
    setError(null);
    setNotice(null);
    try {
      const doc = await api.workflowLoad(id);
      applyDocument(doc);
      setNotice(`Opened "${doc.name}".`);
    } catch (e) {
      setError(asWorkflowProblem(e));
    }
  };

  const save = async (): Promise<boolean> => {
    const doc = buildDocument();
    if (!doc) {
      setError({ message: "Create a workflow before saving." });
      return false;
    }
    // Saving keeps a draft: nodes may still be unconnected or refer to a macro that
    // is not recorded yet. Running validates everything, including those macros.
    if (doc.name.trim() === "") {
      setError({ message: "Give the workflow a name before saving it." });
      return false;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.workflowSave(doc);
      const now = new Date().toISOString();
      setMeta((previous) =>
        previous ? { ...previous, modifiedAt: now } : previous,
      );
      setSaved(snapshot(name, nodes, edges, variables));
      setNotice("Workflow saved.");
      await refreshLibrary();
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const rename = async (id: string, nextName: string): Promise<boolean> => {
    setBusy(true);
    try {
      await api.workflowRename(id, nextName);
      if (meta?.id === id) {
        const trimmed = nextName.trim();
        setNameState(trimmed);
        setSaved(snapshot(trimmed, nodes, edges, variables));
        setMeta((previous) =>
          previous
            ? { ...previous, modifiedAt: new Date().toISOString() }
            : previous,
        );
      }
      setNotice("Workflow renamed.");
      await refreshLibrary();
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async (id: string): Promise<boolean> => {
    setBusy(true);
    try {
      await api.workflowDuplicate(id, `${name} copy`);
      setNotice("Workflow duplicated.");
      await refreshLibrary();
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string, label: string): Promise<boolean> => {
    if (!window.confirm(`Delete "${label}" permanently?`)) return false;
    setBusy(true);
    try {
      await api.workflowDelete(id);
      if (meta?.id === id) {
        // The canvas still holds the workflow, but the file is gone. Mark it unsaved
        // so saving recreates it and the dirty indicator tells the truth.
        setSaved(null);
      }
      setNotice("Workflow deleted.");
      await refreshLibrary();
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const exportJson = async (id: string): Promise<string> => {
    try {
      return await api.workflowExport(id);
    } catch (e) {
      setError(asWorkflowProblem(e));
      throw e;
    }
  };

  const importJson = async (json: string): Promise<boolean> => {
    if (!confirmReplace("Import a workflow")) return false;
    setBusy(true);
    try {
      const doc = await api.workflowImport(json);
      applyDocument(doc);
      setNotice(`Imported "${doc.name}" with ${doc.nodes.length} nodes.`);
      await refreshLibrary();
      return true;
    } catch (e) {
      const problem = asWorkflowProblem(e);
      // Import errors are often strings, which `asWorkflowProblem` keeps verbatim.
      setError(problem);
      throw new Error(problem.message);
    } finally {
      setBusy(false);
    }
  };

  const createFromTemplate = async (
    template: WorkflowTemplate,
  ): Promise<boolean> => {
    if (!confirmReplace(`Create "${template.name}"`)) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      // Get a fresh id first, then save the template document. The default nodes
      // from `workflowNew` are discarded, and an existing workflow is never touched.
      const base = await api.workflowNew(template.name);
      const doc = templateDocument(template, base.id, base.createdAt);
      await api.workflowSave(doc);
      applyDocument(doc);
      setNotice(`Created "${template.name}" from a template. Nothing has run.`);
      await refreshLibrary();
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addNode = (type: WorkflowNodeType) => {
    if (type === "start" || type === "end") return;
    recordHistory();
    const id = newNodeId(new Set(nodes.map((n) => n.id)));
    setNodes((previous) => [
      ...previous,
      {
        id,
        kind: defaultKind(type, variables),
        label: "",
        position: freeNodePosition(previous),
      },
    ]);
    setSelected(id);
    setError(null);
  };

  const removeNode = (id: string) => {
    const attached = edges.filter(
      (edge) => edge.source === id || edge.target === id,
    ).length;
    if (
      attached > 0 &&
      !window.confirm(
        `Delete this node and its ${attached} connection${attached === 1 ? "" : "s"}?`,
      )
    ) {
      return;
    }
    recordHistory();
    setNodes((previous) => previous.filter((node) => node.id !== id));
    setEdges((previous) =>
      previous.filter((edge) => edge.source !== id && edge.target !== id),
    );
    if (selected === id) setSelected(null);
  };

  const updateNodeKind = (id: string, kind: WorkflowNodeKind) => {
    recordHistory();
    setNodes((previous) =>
      previous.map((node) => (node.id === id ? { ...node, kind } : node)),
    );
  };

  const updateNodeLabel = (id: string, label: string) => {
    recordHistory();
    setNodes((previous) =>
      previous.map((node) => (node.id === id ? { ...node, label } : node)),
    );
  };

  const beginNodeMove = (id: string) => {
    if (moveGroup.current === id) return;
    recordHistory();
    moveGroup.current = id;
  };

  const endNodeMove = () => {
    moveGroup.current = null;
  };

  const moveNode = (id: string, position: WorkflowPosition) => {
    // A drag produces a position update on every frame. Record only the start of
    // the drag, not one history entry per pixel. A programmatic move still gets one.
    if (moveGroup.current !== id) {
      beginNodeMove(id);
    }
    setNodes((previous) =>
      previous.map((node) => (node.id === id ? { ...node, position } : node)),
    );
  };

  const connect = (
    source: string,
    target: string,
    sourcePort: WorkflowPort = "next",
    targetPort: WorkflowPort = "next",
  ) => {
    if (source === target) {
      setError({ message: "A node cannot connect to itself." });
      return;
    }
    // One connection per named output port; the backend enforces the same rule.
    if (
      edges.some(
        (edge) =>
          edge.source === source && (edge.sourcePort ?? "next") === sourcePort,
      )
    ) {
      setError({
        message:
          "That output already has a connection. Remove the existing connection before drawing another.",
      });
      return;
    }
    recordHistory();
    setEdges((previous) => [
      ...previous,
      {
        id: newEdgeId(
          source,
          target,
          new Set(previous.map((e) => e.id)),
          sourcePort,
          targetPort,
        ),
        source,
        target,
        sourcePort,
        targetPort,
      },
    ]);
    setError(null);
  };

  const updateVariables = (next: WorkflowVariable[]) => {
    recordHistory();
    setVariables(next);
    setError(null);
  };

  const addVariable = (kind: WorkflowVariableType) => {
    const base =
      kind === "number" ? "counter" : kind === "boolean" ? "flag" : "text";
    let name = base;
    for (
      let n = 2;
      variables.some((v) => v.name === name) ||
      nodes.some((node) => node.id === name);
      n++
    ) {
      name = `${base}${n}`;
    }
    updateVariables([
      ...variables,
      {
        name,
        kind,
        initial:
          kind === "number"
            ? { type: "number", value: 0 }
            : kind === "boolean"
              ? { type: "boolean", value: false }
              : { type: "string", value: "" },
      },
    ]);
  };

  const updateVariable = (index: number, patch: Partial<WorkflowVariable>) => {
    updateVariables(
      variables.map((variable, i) =>
        i === index ? { ...variable, ...patch } : variable,
      ),
    );
  };

  const removeVariable = (name: string) => {
    updateVariables(variables.filter((variable) => variable.name !== name));
  };

  const removeEdge = (id: string) => {
    recordHistory();
    setEdges((previous) => previous.filter((edge) => edge.id !== id));
  };

  const startRun = async (mode: "real" | "simulation"): Promise<boolean> => {
    const doc = buildDocument();
    if (!doc) {
      setError({ message: "Create a workflow before running it." });
      return false;
    }
    // Full validation, including every Run Macro node, before any input is sent.
    // The backend validates again; this is only the editor's early feedback.
    const problem = validateWorkflow(doc, macroIds);
    if (problem) {
      setError(problem);
      return false;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      if (mode === "simulation") await api.workflowSimulate(doc);
      else await api.workflowRun(doc);
      setWake((n) => n + 1);
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const run = () => startRun("real");
  const simulate = () => startRun("simulation");

  const updateViewport = (next: WorkflowViewport) => {
    setViewportState(next);
  };

  const stop = () => {
    setWake((n) => n + 1);
    void api.workflowStop().catch((e) => setError(asWorkflowProblem(e)));
  };

  const pause = () => {
    setWake((n) => n + 1);
    void api.workflowPause().catch((e) => setError(asWorkflowProblem(e)));
  };

  const resume = () => {
    setWake((n) => n + 1);
    void api.workflowResume().catch((e) => setError(asWorkflowProblem(e)));
  };

  return {
    library,
    macros,
    meta,
    name,
    setName: updateName,
    nodes,
    edges,
    variables,
    viewport,
    setViewport: updateViewport,
    selected,
    select: setSelected,
    selectedNode: nodes.find((node) => node.id === selected) ?? null,
    saved,
    dirty,
    error,
    notice,
    setNotice,
    setError,
    clearError: () => setError(null),
    problemNodeId,
    busy,
    status,
    running,
    simulating,
    issues,
    issuesChecking,
    issuesError,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undo,
    redo,
    createNew,
    createFromTemplate,
    open,
    save,
    rename,
    duplicate,
    remove,
    exportJson,
    importJson,
    addNode,
    addVariable,
    updateVariable,
    removeVariable,
    removeNode,
    updateNodeKind,
    updateNodeLabel,
    moveNode,
    beginNodeMove,
    endNodeMove,
    connect,
    removeEdge,
    run,
    simulate,
    stop,
    pause,
    resume,
    refreshMacros,
  };
}
