const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3001";

export type WorkflowRunStatus = "running" | "success" | "error" | "cancelled";

export type NodeRunStatus =
  | "running"
  | "waiting"
  | "success"
  | "error"
  | "skipped";

export interface WorkflowRunRecord {
  id: string;
  workflowId: string;
  status: WorkflowRunStatus;
  inputText: string;
  finalText: string;
  error: string;
  startedAt: string;
  endedAt?: string | null;
  durationMs?: number | null;
}

export interface NodeRunRecord {
  id: string;
  runId: string;
  nodeId: string;
  nodeType: string;
  nodeTitle: string;
  status: NodeRunStatus;
  input?: unknown;
  output?: unknown;
  error: string;
  durationMs?: number | null;
  createdAt: string;
}
//创建一次workflow的运行记录
export async function createWorkflowRunApi(input: {
  workflowId: string;
  inputText?: string;
}) {
  const response = await fetch(`${API_BASE_URL}/workflow-runs`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Failed to create workflow run.");
  }

  const data = await response.json();

  return data.run as WorkflowRunRecord;
}
//创建一个节点的运行记录
export async function createNodeRunApi(
  runId: string,
  input: {
    nodeId: string;
    nodeType: string;
    nodeTitle: string;
    status: NodeRunStatus;
    input?: unknown;
    output?: unknown;
    error?: string;
    durationMs?: number;
  },
) {
  const response = await fetch(
    `${API_BASE_URL}/workflow-runs/${runId}/node-runs`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    },
  );

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Failed to create node run.");
  }

  const data = await response.json();

  return data.nodeRun as NodeRunRecord;
}
//完成一次workflow的运行
export async function completeWorkflowRunApi(
  runId: string,
  input: {
    status: Exclude<WorkflowRunStatus, "running">;
    finalText?: string;
    error?: string;
    durationMs?: number;
  },
) {
  const response = await fetch(
    `${API_BASE_URL}/workflow-runs/${runId}/complete`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(input),
    },
  );

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Failed to complete workflow run.");
  }

  const data = await response.json();

  return data.run as WorkflowRunRecord;
}
//查询某个workflow的运行历史
export async function listWorkflowRunsApi(workflowId: string) {
  const response = await fetch(
    `${API_BASE_URL}/workflow-runs?workflowId=${encodeURIComponent(workflowId)}`,
  );

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Failed to list workflow runs.");
  }

  const data = await response.json();

  return data.runs as WorkflowRunRecord[];
}
//查询某次的运行详情
export async function getWorkflowRunDetailApi(runId: string) {
  const response = await fetch(`${API_BASE_URL}/workflow-runs/${runId}`);

  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Failed to get workflow run detail.");
  }

  return response.json() as Promise<{
    run: WorkflowRunRecord;
    nodeRuns: NodeRunRecord[];
  }>;
}
