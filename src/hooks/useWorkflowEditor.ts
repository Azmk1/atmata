import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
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
  WorkflowNodeKind,
  WorkflowNodeType,
  WorkflowPort,
  WorkflowPosition,
  WorkflowProblem,
  WorkflowSummary,
  WorkflowVariable,
  WorkflowVariableType,
} from "../lib/types";

export interface WorkflowMeta {
  id: string;
  createdAt: string;
  modifiedAt: string;
}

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
  const [name, setName] = useState("Untitled workflow");
  const [nodes, setNodes] = useState<EditorNode[]>([]);
  const [edges, setEdges] = useState<WorkflowEdge[]>([]);
  const [variables, setVariables] = useState<WorkflowVariable[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<WorkflowProblem | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wake, setWake] = useState(0);

  const status = useWorkflowStatus(wake);
  const running = status.state === "running" || status.state === "stopping";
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

  const applyDocument = (doc: WorkflowDocument) => {
    const nextNodes = toEditorNodes(doc);
    setMeta({
      id: doc.id,
      createdAt: doc.createdAt,
      modifiedAt: doc.modifiedAt,
    });
    setName(doc.name);
    setNodes(nextNodes);
    setEdges(doc.edges);
    setVariables(doc.variables ?? []);
    setSelected(null);
    setSaved(snapshot(doc.name, nextNodes, doc.edges, doc.variables ?? []));
    setError(null);
  };

  const buildDocument = (): WorkflowDocument | null => {
    if (!meta) return null;
    return toWorkflowDocument(meta, name, nodes, edges, undefined, variables);
  };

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
        setName(trimmed);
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

  const addNode = (type: WorkflowNodeType) => {
    if (type === "start" || type === "end") return;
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
    setNodes((previous) => previous.filter((node) => node.id !== id));
    setEdges((previous) =>
      previous.filter((edge) => edge.source !== id && edge.target !== id),
    );
    if (selected === id) setSelected(null);
  };

  const updateNodeKind = (id: string, kind: WorkflowNodeKind) => {
    setNodes((previous) =>
      previous.map((node) => (node.id === id ? { ...node, kind } : node)),
    );
  };

  const updateNodeLabel = (id: string, label: string) => {
    setNodes((previous) =>
      previous.map((node) => (node.id === id ? { ...node, label } : node)),
    );
  };

  const moveNode = (id: string, position: WorkflowPosition) => {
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
    if (source === target) return;
    // One connection per named output port; the backend enforces the same rule.
    if (
      edges.some(
        (edge) =>
          edge.source === source && (edge.sourcePort ?? "next") === sourcePort,
      )
    ) {
      return;
    }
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
    setEdges((previous) => previous.filter((edge) => edge.id !== id));
  };

  const run = async (): Promise<boolean> => {
    const doc = buildDocument();
    if (!doc) {
      setError({ message: "Create a workflow before running it." });
      return false;
    }
    // Full validation, including every Run Macro node, before any input is sent.
    const problem = validateWorkflow(doc, macroIds);
    if (problem) {
      setError(problem);
      return false;
    }
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await api.workflowRun(doc);
      setWake((n) => n + 1);
      return true;
    } catch (e) {
      setError(asWorkflowProblem(e));
      return false;
    } finally {
      setBusy(false);
    }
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
    setName,
    nodes,
    edges,
    variables,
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
    createNew,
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
    connect,
    removeEdge,
    run,
    stop,
    pause,
    resume,
    refreshMacros,
  };
}
