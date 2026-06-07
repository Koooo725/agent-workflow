const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3001";

export interface ToolDefinition {
  name: string;
  title?: string;
  label: string;
  description: string;
  category?: string;
  parameters: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  recommendedConditionFields?: Array<{
    label: string;
    path: string;
    type: string;
    suggestedOperators?: string[];
    description?: string;
  }>;
}

export interface ExecuteToolResult {
  text: string;
  data: unknown;
  meta?: Record<string, unknown>;
  raw?: unknown;
}

export async function fetchTools(): Promise<ToolDefinition[]> {
  const res = await fetch(`${API_BASE_URL}/tools`);

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || "Fetch tools failed");
  }

  return data.tools ?? [];
}

export async function executeTool(
  params: {
    toolName: string;
    args: Record<string, unknown>;
  },
  options: {
    signal?: AbortSignal;
  } = {},
): Promise<ExecuteToolResult> {
  const res = await fetch(`${API_BASE_URL}/tools/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
    signal: options.signal,
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    throw new Error(data?.error || "Tool execution failed");
  }

  return {
    text: data.text,
    data: data.data,
    meta: data.meta,
    raw: data.raw,
  };
}
