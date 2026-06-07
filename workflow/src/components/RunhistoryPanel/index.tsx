import { useEffect, useMemo, useState } from "react";
import {
  getWorkflowRunDetailApi,
  listWorkflowRunsApi,
  type NodeRunRecord,
  type WorkflowRunRecord,
} from "../../api/workflowRuns";
import { useWorkflowStore } from "../../store/workflow";

type Status = WorkflowRunRecord["status"] | NodeRunRecord["status"];

function formatDateTime(value?: string | null) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

function formatDuration(durationMs?: number | null) {
  if (durationMs === null || durationMs === undefined) {
    return "-";
  }

  if (durationMs < 1000) {
    return `${durationMs}ms`;
  }

  return `${(durationMs / 1000).toFixed(2)}s`;
}

function safeJson(value: unknown) {
  if (value === undefined) return "";

  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function getStatusLabel(status: Status) {
  const labels: Record<string, string> = {
    running: "运行中",
    waiting: "等待中",
    success: "成功",
    error: "失败",
    skipped: "跳过",
    cancelled: "已取消",
  };

  return labels[status] || status;
}

export default function RunhistoryPanel() {
  const currentWorkflowId = useWorkflowStore((state) => state.currentWorkflowId);
  const isRunning = useWorkflowStore((state) => state.isRunning);
  const [runs, setRuns] = useState<WorkflowRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [nodeRuns, setNodeRuns] = useState<NodeRunRecord[]>([]);
  const [isLoadingRuns, setIsLoadingRuns] = useState(false);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedRun = useMemo(() => {
    return runs.find((run) => run.id === selectedRunId) || null;
  }, [runs, selectedRunId]);

  const loadRunDetail = async (runId: string) => {
    setSelectedRunId(runId);
    setIsLoadingDetail(true);
    setError(null);

    try {
      const detail = await getWorkflowRunDetailApi(runId);
      setNodeRuns(detail.nodeRuns);
    } catch (loadError: any) {
      setNodeRuns([]);
      setError(loadError?.message || "加载运行详情失败。");
    } finally {
      setIsLoadingDetail(false);
    }
  };

  const loadRuns = async () => {
    if (!currentWorkflowId) {
      setRuns([]);
      setSelectedRunId(null);
      setNodeRuns([]);
      setError(null);
      return;
    }

    setIsLoadingRuns(true);
    setError(null);

    try {
      const nextRuns = await listWorkflowRunsApi(currentWorkflowId);
      setRuns(nextRuns);

      const nextSelectedRunId =
        selectedRunId && nextRuns.some((run) => run.id === selectedRunId)
          ? selectedRunId
          : nextRuns[0]?.id || null;

      if (nextSelectedRunId) {
        await loadRunDetail(nextSelectedRunId);
      } else {
        setSelectedRunId(null);
        setNodeRuns([]);
      }
    } catch (loadError: any) {
      setError(loadError?.message || "加载运行历史失败。");
    } finally {
      setIsLoadingRuns(false);
    }
  };

  useEffect(() => {
    void loadRuns();
  }, [currentWorkflowId]);

  useEffect(() => {
    if (!isRunning) {
      void loadRuns();
    }
  }, [isRunning]);

  return (
    <div className="panel run-history-panel">
      <div className="run-history-header">
        <h2>运行历史</h2>
        <button
          className="run-history-refresh-btn"
          onClick={() => void loadRuns()}
          disabled={!currentWorkflowId || isLoadingRuns}
        >
          刷新
        </button>
      </div>

      {!currentWorkflowId && (
        <div className="empty-state">
          当前 workflow 还没有数据库 ID。保存或运行一次后，这里会显示运行历史。
        </div>
      )}

      {currentWorkflowId && (
        <div className="run-history-workflow-id">
          Workflow ID: <code>{currentWorkflowId}</code>
        </div>
      )}

      {currentWorkflowId && error && (
        <div className="validation-error">{error}</div>
      )}

      {currentWorkflowId && isLoadingRuns && (
        <div className="empty-state">正在加载运行历史...</div>
      )}

      {currentWorkflowId && !isLoadingRuns && runs.length === 0 && (
        <div className="empty-state">
          暂无运行记录。运行当前 workflow 后会自动创建一条 run。
        </div>
      )}

      {currentWorkflowId && runs.length > 0 && (
        <div className="run-history-list">
          {runs.map((run) => (
            <button
              key={run.id}
              className={`run-history-item ${
                selectedRunId === run.id ? "active" : ""
              }`}
              onClick={() => void loadRunDetail(run.id)}
            >
              <span className={`debug-status status-${run.status}`}>
                {getStatusLabel(run.status)}
              </span>
              <span className="run-history-item-main">
                <strong>{formatDateTime(run.startedAt)}</strong>
                <span>{formatDuration(run.durationMs)}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {selectedRun && (
        <div className="run-history-detail">
          <div className="run-history-detail-header">
            <span className={`debug-status status-${selectedRun.status}`}>
              {getStatusLabel(selectedRun.status)}
            </span>
            <span>{formatDuration(selectedRun.durationMs)}</span>
          </div>

          <div className="run-history-meta">
            <div>开始：{formatDateTime(selectedRun.startedAt)}</div>
            <div>结束：{formatDateTime(selectedRun.endedAt)}</div>
          </div>

          {selectedRun.inputText && (
            <details className="debug-output">
              <summary>输入</summary>
              <pre>{selectedRun.inputText}</pre>
            </details>
          )}

          {selectedRun.finalText && (
            <details className="debug-output" open>
              <summary>最终输出</summary>
              <pre>{selectedRun.finalText}</pre>
            </details>
          )}

          {selectedRun.error && (
            <div className="validation-error">{selectedRun.error}</div>
          )}

          <h3 className="sub-title">节点记录</h3>

          {isLoadingDetail && (
            <div className="empty-state">正在加载节点记录...</div>
          )}

          {!isLoadingDetail && nodeRuns.length === 0 && (
            <div className="empty-state">暂无节点记录。</div>
          )}

          {!isLoadingDetail && nodeRuns.length > 0 && (
            <div className="node-debug-list">
              {nodeRuns.map((nodeRun) => (
                <details key={nodeRun.id} className="node-debug-item">
                  <summary>
                    <span>
                      [{nodeRun.nodeType}] {nodeRun.nodeTitle}
                    </span>
                    <span className={`debug-status status-${nodeRun.status}`}>
                      {getStatusLabel(nodeRun.status)}
                    </span>
                  </summary>

                  <div className="debug-last-log">
                    耗时：{formatDuration(nodeRun.durationMs)}
                  </div>

                  {nodeRun.error && (
                    <div className="validation-error">{nodeRun.error}</div>
                  )}

                  <div className="node-debug-section">
                    <strong>Input</strong>
                    <pre>{safeJson(nodeRun.input)}</pre>
                  </div>

                  <div className="node-debug-section">
                    <strong>Output</strong>
                    <pre>{safeJson(nodeRun.output)}</pre>
                  </div>
                </details>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
