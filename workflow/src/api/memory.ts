const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3001";

export type MemoryRole = "user" | "assistant" | "system";

export interface MemoryRecord {
  id: string;
  workflowId: string;
  role: MemoryRole;
  content: string;
  source: string;
  enabled: boolean;
  importance: number;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

async function readError(response: Response, fallback: string) {
  const error = await response.json().catch(() => null);
  return new Error(error?.error || fallback);
}

export async function listMemoryApi(input: {
  workflowId: string;
  enabledOnly?: boolean;
  limit?: number;
}) {
  const params = new URLSearchParams({
    workflowId: input.workflowId,
    enabledOnly: String(input.enabledOnly ?? false),
    limit: String(input.limit ?? 50),
  });

  const response = await fetch(`${API_BASE_URL}/memory?${params.toString()}`);

  if (!response.ok) {
    throw await readError(response, "Failed to list memory.");
  }

  const data = await response.json();

  return data.memory as MemoryRecord[];
}

export async function createMemoryApi(input: {
  workflowId: string;
  role: MemoryRole;
  content: string;
  source?: string;
  enabled?: boolean;
  importance?: number;
  tags?: string[];
}) {
  const response = await fetch(`${API_BASE_URL}/memory`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw await readError(response, "Failed to create memory.");
  }

  const data = await response.json();

  return data.memoryItem as MemoryRecord;
}

export async function updateMemoryApi(
  id: string,
  input: {
    content?: string;
    enabled?: boolean;
    importance?: number;
    tags?: string[];
  },
) {
  const response = await fetch(`${API_BASE_URL}/memory/${id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });

  if (!response.ok) {
    throw await readError(response, "Failed to update memory.");
  }

  const data = await response.json();

  return data.memoryItem as MemoryRecord;
}

export async function deleteMemoryApi(id: string) {
  const response = await fetch(`${API_BASE_URL}/memory/${id}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    throw await readError(response, "Failed to delete memory.");
  }

  return response.json() as Promise<{ ok: true }>;
}

export async function clearWorkflowMemoryApi(workflowId: string) {
  const response = await fetch(
    `${API_BASE_URL}/memory?workflowId=${encodeURIComponent(workflowId)}`,
    {
      method: "DELETE",
    },
  );

  if (!response.ok) {
    throw await readError(response, "Failed to clear memory.");
  }

  return response.json() as Promise<{ ok: true; deletedCount: number }>;
}
