import { query } from "../db/pool.ts";

export type WorkflowRunStatus = "running" | "success" | "error" | "cancelled";

export type NodeRunStatus =
  | "running"
  | "waiting"
  | "success"
  | "error"
  | "skipped";

function toJsonb(value: unknown) {
  if (value === undefined) {
    return null;
  }

  return JSON.stringify(value);
}

function mapWorkflowRunRow(row: any) {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    status: row.status,
    inputText: row.input_text || "",
    finalText: row.final_text || "",
    error: row.error || "",
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationMs: row.duration_ms,
  };
}

function mapNodeRunRow(row: any) {
  return {
    id: row.id,
    runId: row.run_id,
    nodeId: row.node_id,
    nodeType: row.node_type,
    nodeTitle: row.node_title,
    status: row.status,
    input: row.input_json,
    output: row.output_json,
    error: row.error || "",
    durationMs: row.duration_ms,
    createdAt: row.created_at,
  };
}

export async function createWorkflowRun(input: {
  workflowId: string;
  inputText?: string;
}) {
  const result = await query(
    `
    insert into workflow_runs (
      workflow_id,
      status,
      input_text,
      started_at
    )
    values ($1, 'running', $2, now())
    returning *
    `,
    [input.workflowId, input.inputText || ""],
  );

  return mapWorkflowRunRow(result.rows[0]);
}

export async function createNodeRun(input: {
  runId: string;
  nodeId: string;
  nodeType: string;
  nodeTitle: string;
  status: NodeRunStatus;
  input?: unknown;
  output?: unknown;
  error?: string;
  durationMs?: number;
}) {
  const result = await query(
    `
    insert into node_runs (
      run_id,
      node_id,
      node_type,
      node_title,
      status,
      input_json,
      output_json,
      error,
      duration_ms
    )
    values (
      $1,
      $2,
      $3,
      $4,
      $5,
      $6::jsonb,
      $7::jsonb,
      $8,
      $9
    )
    returning *
    `,
    [
      input.runId,
      input.nodeId,
      input.nodeType,
      input.nodeTitle,
      input.status,
      toJsonb(input.input),
      toJsonb(input.output),
      input.error || "",
      input.durationMs ?? null,
    ],
  );

  return mapNodeRunRow(result.rows[0]);
}

export async function completeWorkflowRun(input: {
  runId: string;
  status: Exclude<WorkflowRunStatus, "running">;
  finalText?: string;
  error?: string;
  durationMs?: number;
}) {
  const result = await query(
    `
    update workflow_runs
    set
      status = $2,
      final_text = $3,
      error = $4,
      ended_at = now(),
      duration_ms = $5
    where id = $1
    returning *
    `,
    [
      input.runId,
      input.status,
      input.finalText || "",
      input.error || "",
      input.durationMs ?? null,
    ],
  );

  if (result.rows.length === 0) {
    return null;
  }

  return mapWorkflowRunRow(result.rows[0]);
}

export async function listWorkflowRuns(workflowId: string) {
  const result = await query(
    `
    select *
    from workflow_runs
    where workflow_id = $1
    order by started_at desc
    `,
    [workflowId],
  );

  return result.rows.map(mapWorkflowRunRow);
}

export async function getWorkflowRunDetail(runId: string) {
  const runResult = await query(
    `
    select *
    from workflow_runs
    where id = $1
    `,
    [runId],
  );

  if (runResult.rows.length === 0) {
    return null;
  }

  const nodeRunsResult = await query(
    `
    select *
    from node_runs
    where run_id = $1
    order by created_at asc
    `,
    [runId],
  );

  return {
    run: mapWorkflowRunRow(runResult.rows[0]),
    nodeRuns: nodeRunsResult.rows.map(mapNodeRunRow),
  };
}
