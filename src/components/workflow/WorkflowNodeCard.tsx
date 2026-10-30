import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import {
  Circle,
  Clock,
  GitBranch,
  Keyboard,
  MousePointerClick,
  Play,
  Plus,
  Repeat,
  Square,
  Variable,
} from "lucide-react";
import type { WorkflowNodeType, WorkflowPort } from "../../lib/types";

export interface WorkflowNodeData extends Record<string, unknown> {
  title: string;
  detail: string;
  type: WorkflowNodeType;
  active: boolean;
  problem: boolean;
  selected: boolean;
  loopIteration?: number | null;
  branch?: string | null;
}

export type WorkflowFlowNode = Node<WorkflowNodeData, "workflow">;

const ICONS: Record<WorkflowNodeType, typeof Circle> = {
  start: Circle,
  mouseClick: MousePointerClick,
  keyPress: Keyboard,
  delay: Clock,
  runMacro: Play,
  setVariable: Variable,
  incrementVariable: Plus,
  condition: GitBranch,
  loop: Repeat,
  end: Square,
};

const PORT_NAME: Record<WorkflowPort, string> = {
  next: "Next",
  true: "True",
  false: "False",
  body: "Body",
  exit: "Exit",
};

function PortLabel({
  port,
  side,
  top,
}: {
  port: WorkflowPort;
  side: "left" | "right";
  top: string;
}) {
  const color =
    port === "true"
      ? "text-success"
      : port === "false"
        ? "text-danger"
        : port === "body"
          ? "text-arcane"
          : "text-muted";
  return (
    <span
      className={`pointer-events-none absolute z-10 rounded bg-bg/95 px-1 py-0.5 text-[0.6rem] font-medium tracking-wide shadow-sm ${color} ${
        side === "left"
          ? "-left-1 -translate-x-full"
          : "-right-1 translate-x-full"
      }`}
      style={{ top }}
      aria-hidden="true"
    >
      {PORT_NAME[port]}
    </span>
  );
}

/// One node on the canvas. Only presentation lives here: the execution engine never
/// reads React state, and clicking a node only selects it for the inspector.
export function WorkflowNodeCard({ data }: NodeProps<WorkflowFlowNode>) {
  const Icon = ICONS[data.type];
  const isStart = data.type === "start";
  const isEnd = data.type === "end";
  const isCondition = data.type === "condition";
  const isLoop = data.type === "loop";
  const border = data.active
    ? "border-arcane shadow-[0_0_18px_var(--color-arcane)]"
    : data.problem
      ? "border-danger/80 shadow-[0_0_12px_var(--color-danger)]"
      : data.selected
        ? "border-primary ring-2 ring-primary/35"
        : isStart
          ? "border-success/55"
          : isEnd
            ? "border-danger/45"
            : isCondition
              ? "border-warn/55 bg-warn/5"
              : isLoop
                ? "border-arcane/55 bg-arcane/5"
                : "border-primary/30";

  return (
    <div
      className={`relative w-52 rounded-xl border bg-surface/95 px-3 py-2 text-text backdrop-blur ${border}`}
      data-testid={`wf-node-${data.type}`}
      data-selected={data.selected || undefined}
      data-active={data.active || undefined}
      data-branch={data.branch ?? undefined}
      aria-label={`${data.title}. ${data.detail}`}
    >
      {!isStart && (
        <>
          <Handle
            type="target"
            id="next"
            position={Position.Left}
            style={{ top: "38%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-primary"
          />
          <PortLabel port="next" side="left" top="36%" />
        </>
      )}
      {isLoop && (
        <>
          <Handle
            type="target"
            id="body"
            position={Position.Left}
            style={{ top: "78%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-arcane"
          />
          <PortLabel port="body" side="left" top="76%" />
        </>
      )}

      <div className="flex items-center gap-2">
        <Icon
          size={14}
          aria-hidden="true"
          className={
            data.active
              ? "text-arcane"
              : isCondition
                ? "text-warn"
                : "text-primary"
          }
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
          {data.loopIteration != null
            ? ` · iteration ${data.loopIteration}`
            : ""}
          {data.branch ? ` · ${data.branch}` : ""}
        </p>
      )}
      {!isEnd && !isCondition && !isLoop && (
        <>
          <Handle
            type="source"
            id="next"
            position={Position.Right}
            style={{ top: "38%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-arcane"
          />
          <PortLabel port="next" side="right" top="36%" />
        </>
      )}
      {isCondition && (
        <>
          <Handle
            type="source"
            id="true"
            position={Position.Right}
            style={{ top: "35%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-success"
          />
          <PortLabel port="true" side="right" top="33%" />
          <Handle
            type="source"
            id="false"
            position={Position.Right}
            style={{ top: "76%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-danger"
          />
          <PortLabel port="false" side="right" top="74%" />
        </>
      )}
      {isLoop && (
        <>
          <Handle
            type="source"
            id="body"
            position={Position.Right}
            style={{ top: "35%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-arcane"
          />
          <PortLabel port="body" side="right" top="33%" />
          <Handle
            type="source"
            id="exit"
            position={Position.Right}
            style={{ top: "76%" }}
            className="!h-2.5 !w-2.5 !border-0 !bg-primary"
          />
          <PortLabel port="exit" side="right" top="74%" />
        </>
      )}
    </div>
  );
}
