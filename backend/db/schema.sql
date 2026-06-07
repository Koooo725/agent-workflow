create extension if not exists pgcrypto;

create table if not exists workflows (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  nodes_json jsonb not null,
  edges_json jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid references workflows(id) on delete cascade,
  status text not null check (
    status in ('running', 'success', 'error', 'cancelled')
  ),
  input_text text not null default '',
  final_text text not null default '',
  error text not null default '',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_ms integer
);

create table if not exists node_runs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references workflow_runs(id) on delete cascade,
  node_id text not null,
  node_type text not null,
  node_title text not null,
  status text not null check (
    status in ('running', 'waiting', 'success', 'error', 'skipped')
  ),
  input_json jsonb,
  output_json jsonb,
  error text not null default '',
  duration_ms integer,
  created_at timestamptz not null default now()
);

create table if not exists memory_items (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid references workflows(id) on delete cascade,
  role text not null check (
    role in ('user', 'assistant', 'system')
  ),
  content text not null,
  source text not null default 'manual',
  enabled boolean not null default true,
  importance integer not null default 1,
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_workflows_updated_at
on workflows(updated_at desc);

create index if not exists idx_workflow_runs_workflow_id_started_at
on workflow_runs(workflow_id, started_at desc);

create index if not exists idx_node_runs_run_id
on node_runs(run_id);

create index if not exists idx_memory_items_workflow_id_enabled_created_at
on memory_items(workflow_id, enabled, created_at desc);