import { useEffect, useMemo, useRef } from "react";
import {
  Background,
  Controls,
  ReactFlow,
  type Edge,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { WorkflowEdge, WorkflowPosition } from "../../lib/types";
import type { EditorNode } from "../../lib/workflow";
import { describeNode, nodeTitleFromEditor } from "../../lib/workflow";
import { WorkflowNodeCard, type WorkflowFlowNode } from "./WorkflowNodeCard";

// Defined once: React Flow warns when the type map changes identity every render.
const NODE_TYPES: NodeTypes = { workflow: WorkflowNodeCard };

interface Props {
  nodes: EditorNode[];
  edges: WorkflowEdge[];
  selectedId: string | null;
  activeNodeId: string | null;
  problemNodeId: string | null;
  disabled: boolean;
  onSelect: (id: string | null) => void;
  onMove: (id: string, position: WorkflowPosition) => void;
  onConnect: (source: string, target: string) => void;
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
  problemNodeId,
  disabled,
  onSelect,
  onMove,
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
        },
      })),
    [nodes, selectedId, activeNodeId, problemNodeId],
  );

  const flowEdges = useMemo<Edge[]>(
    () =>
      edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        type: "smoothstep",
        style: { stroke: "#3aa8bb", strokeWidth: 1.5 },
      })),
    [edges],
  );

  return (
    <div
      className="h-[520px] w-full overflow-hidden rounded-xl border border-primary/20 bg-bg/60 lg:h-[600px]"
      data-testid="wf-canvas"
    >
      <ReactFlow
        onInit={(flow) => {
          instance.current = flow;
        }}
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
        minZoom={0.3}
        maxZoom={1.8}
        nodesDraggable={!disabled}
        nodesConnectable={!disabled}
        edgesFocusable={!disabled}
        deleteKeyCode={disabled ? null : ["Backspace", "Delete"]}
        onNodeClick={(_, node) => onSelect(node.id)}
        onPaneClick={() => onSelect(null)}
        onConnect={(connection) => {
          if (connection.source && connection.target) {
            onConnect(connection.source, connection.target);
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
