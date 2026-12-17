-- The assistant's drafts (ADR 0037): what a write tool proposes, for a person to open in the app's
-- own editor and accept or discard. Nothing a draft holds is used until a person accepts it, and
-- accepting runs the editor's own save with every check again.
--
-- An open, discarded or expired draft is its person's alone: the policy checks the person as well
-- as the workspace, as the conversations' does (ADR 0024). An accepted one is the workspace's
-- record of how what it made came to be, so every member reads it.
create table ai_drafts (
  workspace_id uuid not null,
  id uuid not null,
  brand_id uuid not null,
  created_by uuid not null,
  source text not null check (source in ('assistant', 'mcp')),
  conversation_id uuid,
  api_key_id text check (api_key_id is null or length(api_key_id) between 1 and 100),
  -- The MCP client's name as it reported it: shown as reported, never trusted.
  client_name text check (client_name is null or length(client_name) between 1 and 200),
  kind text not null check (kind ~ '^[a-z][a-z_]{0,39}$'),
  subject_id uuid,
  subject_seen timestamptz,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  summary text not null check (length(summary) between 1 and 1000),
  checks jsonb not null default '{"checked": 0, "flagged": []}'
    check (jsonb_typeof(checks) = 'object'),
  provider text check (provider is null or length(provider) between 1 and 40),
  model text check (model is null or length(model) between 1 and 200),
  prompt_version text check (prompt_version is null or length(prompt_version) between 1 and 40),
  status text not null default 'open'
    check (status in ('open', 'accepted', 'discarded', 'expired')),
  edited boolean not null default false,
  resolved_by uuid,
  resolved_at timestamptz,
  result_id uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  primary key (workspace_id, id),
  constraint ai_drafts_source_named check (
    (source = 'assistant' and api_key_id is null and client_name is null)
    or (source = 'mcp' and conversation_id is null)
  ),
  constraint ai_drafts_resolved check (
    (status = 'open') = (resolved_at is null)
    and (status = 'accepted') = (result_id is not null)
  ),
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade,
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete cascade,
  foreign key (workspace_id, conversation_id) references ai_conversations (workspace_id, id)
    on delete set null (conversation_id)
);
create index ai_drafts_open on ai_drafts (workspace_id, created_by, brand_id, created_at desc)
  where status = 'open';
create index ai_drafts_sweep on ai_drafts (status, expires_at);

alter table ai_drafts enable row level security;
alter table ai_drafts force row level security;
create policy person_or_accepted on ai_drafts
  using (
    workspace_id = app_workspace_id() and (created_by = app_user_id() or status = 'accepted')
  )
  with check (workspace_id = app_workspace_id() and created_by = app_user_id());
create policy system_all on ai_drafts to backcast_system using (true) with check (true);

-- The app makes drafts and resolves them; only the system role expires and deletes them.
grant select, insert, update on ai_drafts to backcast_app;
grant select, update, delete on ai_drafts to backcast_system;
