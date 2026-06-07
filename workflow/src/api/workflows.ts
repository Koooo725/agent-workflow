import type { WorkflowEdge, WorkflowNode } from "../types/workflow";
//后端接口地址
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3001";

export interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: string;
  updatedAt: string;
}
//创建workflow
export async function createWorkflowApi(input: {
  name: string;
  description?: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}) {
  const response = await fetch(`${API_BASE_URL}/workflows`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);

    throw new Error(
      error?.error || `Failed to create workflow: ${response.status}`,
    );
  }

  const data = await response.json();

  return data.workflow as WorkflowRecord;
}
//查询workflow列表
export async function listWorkflowsApi() {
  const response = await fetch(`${API_BASE_URL}/workflows`);

  if (!response.ok) {
    const error = await response.json().catch(() => null);

    throw new Error(
      error?.error || `Failed to list workflows: ${response.status}`,
    );
  }

  const data = await response.json();

  return data.workflows as WorkflowRecord[];
}
//根据id获取单个workflow
export async function getWorkflowApi(id: string) {
  const response = await fetch(`${API_BASE_URL}/workflows/${id}`);

  if (!response.ok) {
    const error = await response.json().catch(() => null);

    throw new Error(
      error?.error || `Failed to get workflow: ${response.status}`,
    );
  }

  const data = await response.json();

  return data.workflow as WorkflowRecord;
}
//更新workflow
export async function updateWorkflowApi(
  id: string,
  input: {
    name: string;
    description?: string;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
  },
) {
  const response = await fetch(`${API_BASE_URL}/workflows/${id}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);

    throw new Error(
      error?.error || `Failed to update workflow: ${response.status}`,
    );
  }

  const data = await response.json();

  return data.workflow as WorkflowRecord;
}
//删除workflow
export async function deleteWorkflowApi(id: string) {
  const response = await fetch(`${API_BASE_URL}/workflows/${id}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    const error = await response.json().catch(() => null);

    throw new Error(
      error?.error || `Failed to delete workflow: ${response.status}`,
    );
  }

  return response.json();
}
