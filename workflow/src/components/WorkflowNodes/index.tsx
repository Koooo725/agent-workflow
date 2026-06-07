import { Handle, Position, type NodeProps } from "@xyflow/react";
import type { ReactNode } from "react";
import type {
  InputWorkflowNode,
  LLMWorkflowNode,
  OutputWorkflowNode,
  ToolWorkflowNode,
  ConditionWorkflowNode,
  HumanWorkflowNode,
} from "../../types/workflow";

function NodeCard({
  title,
  badge,
  children,
}: {
  title: string;
  badge: string;
  children?: ReactNode;
}) {
  return (
    <div className="workflow-node-card">
      <div className="workflow-node-header">
        <div className="workflow-node-title">{title}</div>
        <div className="workflow-node-badge">{badge}</div>
      </div>
      {children}
    </div>
  );
}

export function InputNode(props: NodeProps<InputWorkflowNode>) {
  return (
    <div>
      <Handle type="source" position={Position.Bottom} />

      <NodeCard title={props.data.title} badge="Input"></NodeCard>
    </div>
  );
}

export function LLMNode(props: NodeProps<LLMWorkflowNode>) {
  return (
    <div>
      {" "}
      <Handle type="target" position={Position.Top} />{" "}
      <Handle type="source" position={Position.Bottom} />{" "}
      <NodeCard title={props.data.title} badge="LLM"></NodeCard>{" "}
    </div>
  );
}
export function ToolNode(props: NodeProps<ToolWorkflowNode>) {
  return (
    <div>
      {" "}
      <Handle type="target" position={Position.Top} />{" "}
      <Handle type="source" position={Position.Bottom} />{" "}
      <NodeCard title={props.data.title} badge="Tool"></NodeCard>{" "}
    </div>
  );
}
export function OutputNode(props: NodeProps<OutputWorkflowNode>) {
  return (
    <div>
      {" "}
      <Handle type="target" position={Position.Top} />{" "}
      <NodeCard title={props.data.title} badge="Output"></NodeCard>{" "}
    </div>
  );
}

export function ConditionNode({ data }: NodeProps<ConditionWorkflowNode>) {
  return (
    <div className="condition-node">
      <Handle type="target" position={Position.Top} />

      <NodeCard title={data.title} badge="Condition">
        <div className="condition-branches">
          <span className="branch branch-true">true</span>
          <span className="branch branch-false">false</span>
        </div>
      </NodeCard>
      <Handle
        id="true"
        type="source"
        position={Position.Bottom}
        style={{ left: "35%" }}
      />

      <Handle
        id="false"
        type="source"
        position={Position.Bottom}
        style={{ left: "65%" }}
      />
    </div>
  );
}

export function HumanNode({ data }: NodeProps<HumanWorkflowNode>) {
  return (
    <div className="condition-node human-node">
      <Handle type="target" position={Position.Top} />

      <NodeCard title={data.title} badge="Human">
        <div className="condition-branches human-branches">
          <span className="branch branch-approved">approved</span>
          <span className="branch branch-rejected">rejected</span>
        </div>
      </NodeCard>

      <Handle
        id="approved"
        type="source"
        position={Position.Bottom}
        style={{ left: "35%" }}
      />

      <Handle
        id="rejected"
        type="source"
        position={Position.Bottom}
        style={{ left: "65%" }}
      />
    </div>
  );
}
