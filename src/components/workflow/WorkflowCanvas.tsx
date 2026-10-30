import { useEffect, useMemo, useRef } from "react";
import {
  Background,
  Controls,
  ReactFlow,
  type Edge,
  type NodeTypes,
  type ReactFlowInstance,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type {
  WorkflowEdge,
  WorkflowPort,
  WorkflowPosition,
  WorkflowViewport,
} from "../../lib/types";
import type { EditorNode } from "../../lib/workflow";
import {
  describeNode,
  edgeSourcePort,
  edgeTargetPort,
  nodeTitleFromEditor,
  PORT_LABELS,
} from "../../lib/workflow";
import { WorkflowNodeCard, type WorkflowFlowNode } from "./WorkflowNodeCard";

// Defined once: React Flow warns when the type map changes identity every render.
const NODE_TYPES: NodeTypes = { workflow: WorkflowNodeCard };

interface Props {
  nodes: EditorNode[];
  edges: WorkflowEdge[];
  selectedId: string | null;
  activeNodeId: string | null;
  activeBranch: { source: string; port: WorkflowPort } | null;
  activeLoopIteration: number | null;
  problemNodeId: string | null;
  initialViewport: WorkflowViewport | null;
  disabled: boolean;
  onSelect: (id: string | null) => void;
  onMove: (id: string, position: WorkflowPosition) => void;
  onNodeDragStart: (id: string) => void;
  onNodeDragStop: () => void;
  onViewportChange: (viewport: Viewport) => void;
  onConnect: (
    source: string,
    target: string,
    sourcePort: WorkflowPort,
    targetPort: WorkflowPort,
  ) => void;
  onDeleteNode: (id: string) => void;
  onDeleteEdge: (id: string) => void;
}

/// React Flow projection of the editor state.
///
/// Position changes are written back to React state on every drag frame, which is
/// what keeps the canvas controlled (moving a node cannot diverge from the document
/// that will be saved). Edges are plain data; React Flow only draws them.
export function WorkflowCanvas({
  nodes,
  edges,
  selectedId,
  activeNodeId,
  activeBranch,
  activeLoopIteration,
  problemNodeId,
  initialViewport,
  disabled,
  onSelect,
  onMove,
  onNodeDragStart,
  onNodeDragStop,
  onViewportChange,
  onConnect,
  onDeleteNode,
  onDeleteEdge,
}: Props) {
  const instance = useRef<ReactFlowInstance<WorkflowFlowNode, Edge> | null>(
    null,
  );
  const seenCount = useRef(nodes.length);
  // New nodes are placed on a free grid that can fall outside the current view (a saved
  // viewport may be zoomed in). Fitting when the graph grows keeps a node the user just
  // added visible instead of selecting it somewhere off-screen.
  useEffect(() => {
    if (nodes.length > seenCount.current) {
      void instance.current?.fitView({
        padding: 0.25,
        maxZoom: 1,
        duration: 200,
      });
    }
    seenCount.current = nodes.length;
  }, [nodes.length]);

  const flowNodes = useMemo<WorkflowFlowNode[]>(
    () =>
      nodes.map((node) => ({
        id: node.id,
        type: "workflow",
        position: node.position,
        selected: node.id === selectedId,
        data: {
          title: nodeTitleFromEditor(node),
          detail: describeNode(node.kind),
          type: node.kind.type,
          active: node.id === activeNodeId,
          problem: node.id === problemNodeId,
          selected: node.id === selectedId,
          loopIteration:
            node.id === activeNodeId ? activeLoopIteration : undefined,
          branch:
            activeBranch?.source === node.id ? activeBranch.port : undefined,
        },
      })),
    [
      nodes,
      selectedId,
      activeNodeId,
      activeBranch,
      activeLoopIteration,
      problemNodeId,
    ],
  );

  const flowEdges = useMemo<Edge[]>(
    () =>
      edges.map((edge) => {
        const sourcePort = edgeSourcePort(edge);
        const targetPort = edgeTargetPort(edge);
        const active =
          activeBranch?.source === edge.source &&
          activeBranch.port === sourcePort;
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceHandle: sourcePort,
          targetHandle: targetPort,
          type: "smoothstep",
          animated: active,
          label:
            sourcePort === "next" && targetPort === "next"
              ? undefined
              : `${PORT_LABELS[sourcePort]}${
                  targetPort === "body" ? " → body" : ""
                }`,
          labelStyle: { fill: "#9adbe8", fontSize: 10 },
          labelBgStyle: { fill: "#0a1418", fillOpacity: 0.85 },
          style: active
            ? { stroke: "#7cf7ff", strokeWidth: 3 }
            : { stroke: "#3aa8bb", strokeWidth: 1.5 },
        };
      }),
    [edges, activeBranch],
  );

  const fitView = () => {
    void instance.current?.fitView({
      padding: 0.25,
      maxZoom: 1,
      duration: 200,
    });
  };

  const centerSelected = () => {
    const node = nodes.find((entry) => entry.id === selectedId);
    if (!node || !instance.current) return;
    void instance.current.setCenter(
      node.position.x + 104,
      node.position.y + 58,
      {
        zoom: instance.current.getZoom(),
        duration: 220,
      },
    );
  };

  return (
    <div
      className="relative h-[520px] w-full overflow-hidden rounded-xl border border-primary/20 bg-bg/60 lg:h-[600px]"
      data-testid="wf-canvas"
    >
      <div className="absolute right-2 top-2 z-10 flex gap-1.5">
        <button
          type="button"
          onClick={fitView}
          data-testid="wf-fit-view"
          className="focus-ring rounded-md border border-primary/30 bg-bg/90 px-2 py-1 text-xs text-text hover:bg-primary/15"
        >
          Fit view
        </button>
        <button
          type="button"
          onClick={centerSelected}
          disabled={selectedId === null}
          data-testid="wf-center-selected"
          className="focus-ring rounded-md border border-primary/30 bg-bg/90 px-2 py-1 text-xs text-text hover:bg-primary/15 disabled:opacity-40"
        >
          Center selected
        </button>
      </div>
      <ReactFlow
        onInit={(flow) => {
          instance.current = flow;
        }}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        defaultViewport={initialViewport ?? undefined}
        fitView={initialViewport === null}
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        onMoveEnd={(_, nextViewport) => onViewportChange(nextViewport)}
        minZoom={0.3}
        maxZoom={1.8}
        nodesDraggable={!disabled}
        nodesConnectable={!disabled}
        edgesFocusable={!disabled}
        deleteKeyCode={disabled ? null : ["Backspace", "Delete"]}
        onNodeClick={(_, node) => onSelect(node.id)}
        onNodeDragStart={(_, node) => onNodeDragStart(node.id)}
        onNodeDragStop={onNodeDragStop}
        onPaneClick={() => onSelect(null)}
        onConnect={(connection) => {
          if (connection.source && connection.target) {
            onConnect(
              connection.source,
              connection.target,
              (connection.sourceHandle as WorkflowPort | null) ?? "next",
              (connection.targetHandle as WorkflowPort | null) ?? "next",
            );
          }
        }}
        onNodesChange={(changes) => {
          for (const change of changes) {
            if (change.type === "position" && change.position) {
              onMove(change.id, change.position);
            }
          }
        }}
        onNodesDelete={(deleted) =>
          deleted.forEach((node) => onDeleteNode(node.id))
        }
        onEdgesDelete={(deleted) =>
          deleted.forEach((edge) => onDeleteEdge(edge.id))
        }
      >
        <Background color="#1c3944" gap={26} size={1} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
    </div>
  );
}
