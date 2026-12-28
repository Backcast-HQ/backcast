-- Identity providers a workspace's people sign in through (ADR 0064), set by a host's plugin. What's
-- here decides who may be signed in to the workspace, so only backcast_system reaches it, and it
-- holds nothing secret: a certificate is public.
create table sso_providers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces (id) on delete cascade,
  -- The plugin that registered it: only that plugin may change or remove it.
  registered_by text not null check (length(registered_by) between 1 and 200),
  entity_id text not null check (length(entity_id) between 1 and 1024),
  sso_url text not null check (sso_url ~ '^https://' and length(sso_url) <= 2048),
  -- PEM.
  certificate text not null check (length(certificate) <= 16384),
  -- What someone's first sign-in makes them. Never an owner; never a client, who needs brands.
  default_role text not null check (default_role in ('member', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);

-- The addresses a provider may vouch for. A domain is one provider's, whatever the workspace.
create table sso_domains (
  domain text primary key check (domain = lower(domain) and length(domain) between 3 and 253),
  workspace_id uuid not null,
  provider_id uuid not null,
  foreign key (workspace_id, provider_id)
    references sso_providers (workspace_id, id) on delete cascade
);
create index sso_domains_provider on sso_domains (workspace_id, provider_id);

alter table sso_providers enable row level security;
alter table sso_providers force row level security;
create policy system_all on sso_providers to backcast_system using (true) with check (true);
alter table sso_domains enable row level security;
alter table sso_domains force row level security;
create policy system_all on sso_domains to backcast_system using (true) with check (true);

grant select, insert, delete on sso_providers, sso_domains to backcast_system;
-- Never the workspace or the plugin it belongs to.
grant update (entity_id, sso_url, certificate, default_role, updated_at)
  on sso_providers to backcast_system;
