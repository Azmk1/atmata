import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import {
  Circle,
  Clock,
  Keyboard,
  MousePointerClick,
  Play,
  Square,
} from "lucide-react";
import type { WorkflowNodeType } from "../../lib/types";

export interface WorkflowNodeData extends Record<string, unknown> {
  title: string;
  detail: string;
  type: WorkflowNodeType;
  active: boolean;
  problem: boolean;
  selected: boolean;
}

export type WorkflowFlowNode = Node<WorkflowNodeData, "workflow">;

const ICONS: Record<WorkflowNodeType, typeof Circle> = {
  start: Circle,
  mouseClick: MousePointerClick,
  keyPress: Keyboard,
  delay: Clock,
  runMacro: Play,
  end: Square,
};

/// One node on the canvas. Only presentation lives here: the execution engine never
/// reads React state, and clicking a node only selects it for the inspector.
export function WorkflowNodeCard({ data }: NodeProps<WorkflowFlowNode>) {
  const Icon = ICONS[data.type];
  const isStart = data.type === "start";
  const isEnd = data.type === "end";
  const border = data.active
    ? "border-arcane shadow-[0_0_18px_var(--color-arcane)]"
    : data.problem
      ? "border-danger/80 shadow-[0_0_12px_var(--color-danger)]"
      : data.selected
        ? "border-primary/80"
        : "border-primary/30";

  return (
    <div
      className={`w-52 rounded-xl border bg-surface/95 px-3 py-2 text-text backdrop-blur ${border}`}
      data-testid={`wf-node-${data.type}`}
      data-active={data.active || undefined}
    >
      {!isStart && (
        <Handle
          type="target"
          position={Position.Left}
          className="!h-2.5 !w-2.5 !border-0 !bg-primary"
        />
      )}
      <div className="flex items-center gap-2">
        <Icon
          size={14}
          aria-hidden="true"
          className={data.active ? "text-arcane" : "text-primary"}
        />
        <p className="hud-label text-[0.6rem]">{data.type}</p>
      </div>
      <p className="mt-1 truncate text-sm font-semibold" title={data.title}>
        {data.title}
      </p>
      <p className="truncate text-xs text-muted" title={data.detail}>
        {data.detail}
      </p>
      {data.active && (
        <p
          className="mt-1 text-[0.65rem] text-arcane"
          data-testid="wf-node-active"
        >
          Running
        </p>
      )}
      {!isEnd && (
        <Handle
          type="source"
          position={Position.Right}
          className="!h-2.5 !w-2.5 !border-0 !bg-arcane"
        />
      )}
    </div>
  );
}
