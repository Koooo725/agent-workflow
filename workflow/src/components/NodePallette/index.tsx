import { useState } from "react";
import { useWorkflowStore } from "../../store/workflow";
import type { WorkflowNodeType } from "../../types/workflow";

export default function NodePalette({
  view = "nodes",
}: {
  view?: "nodes" | "history";
}) {
  const [workflowName, setWorkflowName] = useState("");
  const addNode = useWorkflowStore((state) => state.addNode);
  const deleteNodeById = useWorkflowStore((state) => state.deleteNodeById);
  const resetWorkflow = useWorkflowStore((state) => state.resetWorkflow);
  const validateWorkflow = useWorkflowStore((state) => state.validateWorkflow);
  const validationResult = useWorkflowStore((state) => state.validationResult);
  const clearValidationResult = useWorkflowStore(
    (state) => state.clearValidationResult,
  );
  const savedWorkflows = useWorkflowStore((state) => state.savedWorkflows);
  const saveWorkflow = useWorkflowStore((state) => state.saveWorkflow);
  const loadWorkflow = useWorkflowStore((state) => state.loadWorkflow);
  const deleteSavedWorkflow = useWorkflowStore(
    (state) => state.deleteSavedWorkflow,
  );
  const selectedNodeId = useWorkflowStore((state) => state.selectedNodeId);
  const runtimeOutput = useWorkflowStore((state) => state.runtimeOutput);
  const runtimeError = useWorkflowStore((state) => state.runtimeError);
  const clearRuntimeResult = useWorkflowStore(
    (state) => state.clearRuntimeResult,
  );
  const runWorkflow = useWorkflowStore((state) => state.runWorkflow);
  const clearExecutionResult = useWorkflowStore(
    (state) => state.clearExecutionResult,
  );
  const executionError = useWorkflowStore((state) => state.executionError);
  const isRunning = useWorkflowStore((state) => state.isRunning);
  const stopWorkflow = useWorkflowStore((state) => state.stopWorkflow);
  const isStopping = useWorkflowStore((state) => state.isStopping);
  const workflowTimeoutMs = useWorkflowStore(
    (state) => state.workflowTimeoutMs,
  );
  const nodeTimeoutMs = useWorkflowStore((state) => state.nodeTimeoutMs);
  const setExecutionTimeouts = useWorkflowStore(
    (state) => state.setExecutionTimeouts,
  );

  const nodeItems: { type: WorkflowNodeType; label: string }[] = [
    { type: "input", label: "添加 Input" },
    { type: "llm", label: "添加 LLM" },
    { type: "tool", label: "添加 Tool" },
    { type: "condition", label: "添加 Condition" },
    { type: "human", label: "添加 Human Approval" },
    { type: "output", label: "添加 Output" },
  ];

  const onDragStart = (
    event: React.DragEvent<HTMLDivElement>,
    nodeType: WorkflowNodeType,
  ) => {
    event.dataTransfer.setData("application/reactflow", nodeType);
    event.dataTransfer.effectAllowed = "move";
  };

  if (view === "history") {
    return (
      <div className="panel">
        <h2>历史工作流</h2>

        <div className="panel-section">
          <input
            className="config-input"
            placeholder="输入工作流名称"
            value={workflowName}
            onChange={(e) => setWorkflowName(e.target.value)}
          />

          <button
            className="secondary-btn"
            onClick={() => {
              saveWorkflow(workflowName);
              setWorkflowName("");
            }}
          >
            保存当前工作流
          </button>
        </div>

        <div className="panel-section">
          {savedWorkflows.length === 0 && (
            <div className="empty-state">暂无保存的工作流</div>
          )}

          {savedWorkflows.map((workflow) => (
            <div key={workflow.id} className="saved-workflow-item">
              <div className="saved-workflow-title">{workflow.name}</div>
              <div className="saved-workflow-meta">
                {new Date(workflow.updatedAt).toLocaleString()}
              </div>

              <div className="saved-workflow-actions">
                <button
                  className="secondary-btn"
                  onClick={() => loadWorkflow(workflow.id)}
                >
                  加载
                </button>
                <button
                  className="danger-btn"
                  onClick={() => deleteSavedWorkflow(workflow.id)}
                >
                  删除
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="panel">
      <h2>节点面板</h2>

      <div className="panel-section">
        <div className="drag-tip">拖拽下面的节点到中间画布创建</div>
        {nodeItems.map((item) => (
          <div
            key={item.type}
            className="draggable-node-item"
            draggable
            onDragStart={(event) => onDragStart(event, item.type)}
          >
            <span>{item.label}</span>
            <span className="drag-badge">拖拽创建</span>
          </div>
        ))}
      </div>

      <div className="panel-section">
        <button
          className="secondary-btn"
          onClick={() => {
            clearValidationResult();
            clearRuntimeResult();
            clearExecutionResult();
            addNode("input");
          }}
        >
          快速添加 Input
        </button>
        <button className="secondary-btn" onClick={validateWorkflow}>
          校验流程
        </button>
        <button
          className="secondary-btn"
          onClick={() => {
            clearExecutionResult();
            runWorkflow();
          }}
          disabled={isRunning}
        >
          {isRunning ? "运行中..." : "运行工作流"}
        </button>
        <button
          className="danger-btn"
          disabled={!isRunning || isStopping}
          onClick={stopWorkflow}
        >
          {isStopping ? "停止中..." : "停止运行"}
        </button>
        <button
          className="danger-btn"
          disabled={!selectedNodeId}
          onClick={() => {
            if (selectedNodeId) {
              deleteNodeById(selectedNodeId);
            }
          }}
        >
          删除当前选中节点
        </button>
        <button className="danger-btn" onClick={resetWorkflow}>
          清空画布
        </button>
      </div>

      <div className="panel-section">
        {validationResult && (
          <div
            className={
              validationResult.isValid
                ? validationResult.warnings.length > 0
                  ? "validation-warning"
                  : "validation-success"
                : "validation-error"
            }
          >
            <strong>
              {validationResult.isValid
                ? validationResult.warnings.length > 0
                  ? "校验通过，但存在风险提示"
                  : "校验通过"
                : "校验未通过"}
            </strong>
            {!validationResult.isValid && (
              <ul className="validation-list">
                {validationResult.errors.map((error, index) => (
                  <li key={index}>{error}</li>
                ))}
              </ul>
            )}
            {validationResult.warnings.length > 0 && (
              <div className="validation-warning-block">
                <strong>Warning</strong>
                <ul className="validation-list">
                  {validationResult.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        {runtimeError && <div className="validation-error">{runtimeError}</div>}
        {runtimeOutput !== null && (
          <div className="runtime-result">
            <strong>当前节点运行结果</strong>
            <pre>{JSON.stringify(runtimeOutput, null, 2)}</pre>
          </div>
        )}
        {executionError && (
          <div className="validation-error">错误提示：{executionError}</div>
        )}

        <h3 className="sub-title">执行设置</h3>
        <div className="config-row">
          <label>Workflow Timeout (秒)</label>
          <input
            className="config-input"
            type="number"
            min={1}
            value={Math.round(workflowTimeoutMs / 1000)}
            onChange={(e) => {
              const seconds = Number(e.currentTarget.value);

              if (!Number.isFinite(seconds) || seconds < 1) {
                return;
              }

              setExecutionTimeouts({
                workflowTimeoutMs: seconds * 1000,
                nodeTimeoutMs,
              });
            }}
          />
        </div>
        <div className="config-row">
          <label>Node Timeout (秒)</label>
          <input
            className="config-input"
            type="number"
            min={1}
            value={Math.round(nodeTimeoutMs / 1000)}
            onChange={(e) => {
              const seconds = Number(e.currentTarget.value);

              if (!Number.isFinite(seconds) || seconds < 1) {
                return;
              }

              setExecutionTimeouts({
                nodeTimeoutMs: seconds * 1000,
                workflowTimeoutMs,
              });
            }}
          />
        </div>
      </div>
    </div>
  );
}
