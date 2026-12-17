-- Turning MCP on and off per workspace (Settings > MCP). /mcp answers a workspace's API keys only
-- while mcp_enabled is true; /v1/query doesn't look at it. Off for every new workspace.
--
-- A workspace that already has a live API key could be using /mcp with it today, so it starts on:
-- nothing that works stops until someone chooses to turn it off. Workspaces with no live key start
-- off.
--
-- The MCP key is an ordinary API key with purpose 'mcp': the same hash, scopes and checks, made and
-- revoked from the MCP tab. A workspace has at most one live MCP key.
--
-- workspaces and api_keys keep their policies and grants. Both force row level security, so the
-- backfill lifts the force for its one statement, as 0055 does: a migrator without BYPASSRLS would
-- otherwise update no rows, silently.
alter table workspaces add column mcp_enabled boolean not null default false;
alter table workspaces no force row level security;
alter table api_keys no force row level security;
update workspaces w set mcp_enabled = true
  where exists (select 1 from api_keys k where k.workspace_id = w.id and k.revoked_at is null);
alter table api_keys force row level security;
alter table workspaces force row level security;

alter table api_keys add column purpose text not null default 'api'
  constraint api_keys_purpose check (purpose in ('api', 'mcp'));
create unique index api_keys_one_live_mcp on api_keys (workspace_id)
  where purpose = 'mcp' and revoked_at is null;
