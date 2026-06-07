import { useCallback, useMemo, useRef } from "react";
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type OnConnect,
  type OnEdgesChange,
  type NodeMouseHandler,
  type OnNodesChange,
  type OnDelete,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import {
  onConnectHandler,
  onEdgesChangeHandler,
  onNodesChangeHandler,
  useWorkflowStore,
} from "../../store/workflow";
import type {
  WorkflowEdge,
  WorkflowNode,
  WorkflowNodeType,
} from "../../types/workflow";
import { workflowNodeTypes } from "../nodeTypes";

function FlowInner({ onNodeSelected }: { onNodeSelected?: () => void }) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const { screenToFlowPosition } = useReactFlow<WorkflowNode, WorkflowEdge>();

  const nodes = useWorkflowStore((state) => state.nodes);
  const edges = useWorkflowStore((state) => state.edges);
  const addNode = useWorkflowStore((state) => state.addNode);
  const deleteNodeById = useWorkflowStore((state) => state.deleteNodeById);
  const setSelectedNodeId = useWorkflowStore(
    (state) => state.setSelectedNodeId,
  );
  const selectedNodeId = useWorkflowStore((state) => state.selectedNodeId);
  const nodeStatusMap = useWorkflowStore((state) => state.nodeStatusMap);

  const styledNodes = useMemo(() => {
    return nodes.map((node) => {
      const status = nodeStatusMap[node.id] || "idle";
      const isSelected = selectedNodeId === node.id;

      let borderColor = "#d1d5db";
      let background = "#ffffff";

      if (status === "running") {
        borderColor = "#2563eb";
        background = "#eff6ff";
      }

      if (status === "success") {
        borderColor = "#10b981";
        background = "#ecfdf5";
      }

      if (status === "error") {
        borderColor = "#ef4444";
        background = "#fef2f2";
      }

      if (isSelected) {
        borderColor = "yellow";
      }
      if (status === "skipped") {
        borderColor = "#9ca3af";
        background = "#f3f4f6";
      }
      if (status === "waiting") {
        borderColor = "#f59e0b";
        background = "#fffbeb";
      }

      return {
        ...node,
        style: {
          ...(node.style || {}),
          border: `2px solid ${borderColor}`,
          borderRadius: "12px",
          background,
          minWidth: 220,
          boxShadow: isSelected
            ? "0 0 0 2px rgba(17, 24, 39, 0.12)"
            : "0 2px 6px rgba(0,0,0,0.06)",
        },
      };
    });
  }, [nodes, nodeStatusMap, selectedNodeId]);

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
  }, []);

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();

      const type = event.dataTransfer.getData(
        "application/reactflow",
      ) as WorkflowNodeType;

      if (!type) return;

      const position = screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });

      addNode(type, position);
    },
    [addNode, screenToFlowPosition],
  );

  const onDelete: OnDelete<WorkflowNode, WorkflowEdge> = useCallback(
    ({ nodes: deletedNodes }) => {
      deletedNodes.forEach((node) => {
        deleteNodeById(node.id);
      });
    },
    [deleteNodeById],
  );

  const onNodesChange: OnNodesChange<WorkflowNode> = (changes) => {
    onNodesChangeHandler(changes);
  };

  const onEdgesChange: OnEdgesChange<WorkflowEdge> = (changes) => {
    onEdgesChangeHandler(changes);
  };

  const onConnect: OnConnect = (connection) => {
    onConnectHandler(connection);
  };

  const onNodeClick: NodeMouseHandler<WorkflowNode> = (_, node) => {
    setSelectedNodeId(node.id);
    onNodeSelected?.();
  };

  return (
    <div ref={wrapperRef} className="flow-wrapper">
      <ReactFlow<WorkflowNode, WorkflowEdge>
        nodes={styledNodes}
        edges={edges}
        nodeTypes={workflowNodeTypes}
        fitView
        deleteKeyCode={["Delete", "Backspace"]}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeClick={onNodeClick}
        onPaneClick={() => setSelectedNodeId(null)}
        onDragOver={onDragOver}
        onDrop={onDrop}
        onDelete={onDelete}
      >
        <MiniMap />
        <Controls />
        <Background />
      </ReactFlow>
    </div>
  );
}

export default function FlowCanvas({
  onNodeSelected,
}: {
  onNodeSelected?: () => void;
}) {
  return (
    <ReactFlowProvider>
      <FlowInner onNodeSelected={onNodeSelected} />
    </ReactFlowProvider>
  );
}
