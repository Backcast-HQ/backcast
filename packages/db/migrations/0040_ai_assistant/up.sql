-- The AI assistant (ADR 0024): each workspace's provider settings, each person's saved
-- conversations, and a usage row per answer.

-- One set of provider settings per workspace. The key is sealed by the vault under a context that
-- names the workspace, provider and base URL, and only ever opened on the server.
create table ai_settings (
  workspace_id uuid primary key references workspaces (id) on delete cascade,
  provider text not null check (provider in ('anthropic', 'openai', 'google', 'openai_compatible')),
  model text not null check (length(model) between 1 and 200 and model = btrim(model)),
  base_url text check (
    base_url is null or (length(base_url) between 8 and 500 and base_url ~ '^https?://[^\s]+$')
  ),
  -- Vault ciphertext: tv1.<key version>.<sealed>. Never logged or sent to the browser.
  sealed_key text check (sealed_key is null or sealed_key ~ '^tv1\.[1-9][0-9]*\..+$'),
  monthly_token_limit bigint check (monthly_token_limit is null or monthly_token_limit > 0),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- An OpenAI-compatible endpoint has no default address; the named providers need their key.
  constraint ai_settings_base_url_needed check (provider <> 'openai_compatible' or base_url is not null),
  constraint ai_settings_key_needed check (provider = 'openai_compatible' or sealed_key is not null),
  foreign key (workspace_id, updated_by) references memberships (workspace_id, user_id)
    on delete set null (updated_by)
);

alter table ai_settings enable row level security;
alter table ai_settings force row level security;
create policy workspace_isolation on ai_settings
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on ai_settings to backcast_system using (true) with check (true);

grant select, insert, update, delete on ai_settings to backcast_app;
grant select on ai_settings to backcast_system;

-- A person's conversations with the assistant on one brand. Private to that person: the policy
-- checks the person as well as the workspace, so no other member (owners included) reads them.
-- They go with the person's membership, and with the brand.
create table ai_conversations (
  workspace_id uuid not null,
  id uuid not null,
  user_id uuid not null,
  brand_id uuid not null,
  title text not null check (length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id),
  unique (workspace_id, id, user_id),
  foreign key (workspace_id, user_id) references memberships (workspace_id, user_id)
    on delete cascade,
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);
create index ai_conversations_recent on ai_conversations (workspace_id, user_id, brand_id, updated_at desc);

-- Each message: the text, and for an answer, the tool calls it made (names and inputs, never
-- results) and the number check's outcome.
create table ai_messages (
  workspace_id uuid not null,
  id uuid not null,
  conversation_id uuid not null,
  user_id uuid not null,
  role text not null check (role in ('user', 'assistant')),
  content text not null check (length(content) <= 100000),
  tool_calls jsonb not null default '[]' check (jsonb_typeof(tool_calls) = 'array'),
  checked jsonb check (checked is null or jsonb_typeof(checked) = 'object'),
  -- The model that wrote an answer, as shown beside it.
  model text check (model is null or length(model) between 1 and 200),
  created_at timestamptz not null default now(),
  primary key (workspace_id, id),
  foreign key (workspace_id, conversation_id, user_id)
    references ai_conversations (workspace_id, id, user_id) on delete cascade
);
create index ai_messages_conversation on ai_messages (workspace_id, conversation_id, created_at);

do $$
declare
  t text;
begin
  foreach t in array array['ai_conversations', 'ai_messages'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy owner_only on %I using (workspace_id = app_workspace_id() and user_id = app_user_id()) '
      'with check (workspace_id = app_workspace_id() and user_id = app_user_id())', t);
    execute format(
      'create policy system_all on %I to backcast_system using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on %I to backcast_app', t);
    execute format('grant select, delete on %I to backcast_system', t);
  end loop;
end $$;

-- One row per answer: who asked, on which brand, which model, the tokens the provider reported,
-- which tools ran and how the number check went. Never the text. Kept for the monthly token limit
-- and for a host's metering.
create table ai_usage (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null,
  -- Not foreign keys: a usage row outlives nothing, but mustn't stop a member leaving either.
  user_id uuid,
  brand_id uuid,
  provider text not null check (length(provider) between 1 and 40),
  model text not null check (length(model) between 1 and 200),
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  tools text[] not null default '{}',
  numbers_checked integer not null default 0 check (numbers_checked >= 0),
  numbers_flagged integer not null default 0 check (numbers_flagged >= 0),
  outcome text not null check (outcome in ('answered', 'failed', 'stopped')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, id)
);
create index ai_usage_month on ai_usage (workspace_id, created_at);

alter table ai_usage enable row level security;
alter table ai_usage force row level security;
create policy workspace_isolation on ai_usage
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on ai_usage to backcast_system using (true) with check (true);

-- The app appends and reads (for the limits); only the system role deletes. A row is written
-- before the answer, so the limits count it while the model works and a lost answer still counts,
-- then filled in with what the answer used: the app may change only those columns. Until then it
-- reads as `stopped`, which is what an answer lost on the way ends as.
grant select, insert on ai_usage to backcast_app;
grant update (input_tokens, output_tokens, tools, numbers_checked, numbers_flagged, outcome)
  on ai_usage to backcast_app;
grant select, delete on ai_usage to backcast_system;
