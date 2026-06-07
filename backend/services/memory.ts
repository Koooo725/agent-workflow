import { query } from "../db/pool.ts";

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

function mapMemoryRow(row: any): MemoryRecord {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    role: row.role,
    content: row.content,
    source: row.source || "manual",
    enabled: row.enabled,
    importance: row.importance,
    tags: row.tags || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeLimit(limit?: number) {
  if (!Number.isFinite(limit)) {
    return 50;
  }

  return Math.max(1, Math.min(100, Math.floor(limit || 50)));
}

export async function listMemoryItems(input: {
  workflowId: string;
  enabledOnly?: boolean;
  limit?: number;
}) {
  const limit = normalizeLimit(input.limit);
  const params: unknown[] = [input.workflowId];
  const where = ["workflow_id = $1"];

  if (input.enabledOnly) {
    where.push("enabled = true");
  }

  params.push(limit);

  const result = await query(
    `
    select *
    from memory_items
    where ${where.join(" and ")}
    order by created_at desc
    limit $${params.length}
    `,
    params,
  );

  return result.rows.map(mapMemoryRow);
}

export async function createMemoryItem(input: {
  workflowId: string;
  role: MemoryRole;
  content: string;
  source?: string;
  enabled?: boolean;
  importance?: number;
  tags?: string[];
}) {
  const result = await query(
    `
    insert into memory_items (
      workflow_id,
      role,
      content,
      source,
      enabled,
      importance,
      tags
    )
    values ($1, $2, $3, $4, $5, $6, $7)
    returning *
    `,
    [
      input.workflowId,
      input.role,
      input.content,
      input.source || "manual",
      input.enabled ?? true,
      input.importance ?? 1,
      input.tags || [],
    ],
  );

  return mapMemoryRow(result.rows[0]);
}

export async function updateMemoryItem(
  id: string,
  input: {
    content?: string;
    enabled?: boolean;
    importance?: number;
    tags?: string[];
  },
) {
  const updates: string[] = [];
  const params: unknown[] = [id];

  if (input.content !== undefined) {
    params.push(input.content);
    updates.push(`content = $${params.length}`);
  }

  if (input.enabled !== undefined) {
    params.push(input.enabled);
    updates.push(`enabled = $${params.length}`);
  }

  if (input.importance !== undefined) {
    params.push(input.importance);
    updates.push(`importance = $${params.length}`);
  }

  if (input.tags !== undefined) {
    params.push(input.tags);
    updates.push(`tags = $${params.length}`);
  }

  if (updates.length === 0) {
    const existing = await query(
      `
      select *
      from memory_items
      where id = $1
      `,
      [id],
    );

    return existing.rows[0] ? mapMemoryRow(existing.rows[0]) : null;
  }

  const result = await query(
    `
    update memory_items
    set
      ${updates.join(", ")},
      updated_at = now()
    where id = $1
    returning *
    `,
    params,
  );

  return result.rows[0] ? mapMemoryRow(result.rows[0]) : null;
}

export async function deleteMemoryItem(id: string) {
  const result = await query(
    `
    delete from memory_items
    where id = $1
    returning id
    `,
    [id],
  );

  return result.rows.length > 0;
}

export async function clearWorkflowMemory(workflowId: string) {
  const result = await query(
    `
    delete from memory_items
    where workflow_id = $1
    returning id
    `,
    [workflowId],
  );

  return result.rowCount || 0;
}
