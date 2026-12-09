-- Shopify shop/redact requests, kept until they're carried out, so a restart or crash between
-- answering Shopify and erasing can't lose one: Shopify won't send it again. The webhook records
-- the request here before it answers; a worker job erases, and a sweep sends the job again for any
-- request not done. The row belongs to the workspace whose app received it, and the erase stays in
-- that workspace.
create table shopify_redactions (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  -- The Shopify app's client ID, kept so removing the app doesn't stop the erase.
  client_id text not null check (length(client_id) between 1 and 200),
  shop text not null check (shop ~ '^[a-z0-9][a-z0-9-]*\.myshopify\.com$'),
  -- Logins made after this aren't the uninstalled grant's (48 hours before Shopify sent it, and an
  -- hour for clocks). The same for every retry of one request, so a retry finds the same row.
  uninstalled_by timestamptz not null,
  received_at timestamptz not null default now(),
  done_at timestamptz,
  -- erased: everything found was erased. review: something was kept for a person, as logged.
  outcome text check (outcome in ('erased', 'review')),
  constraint shopify_redactions_done check ((done_at is null) = (outcome is null)),
  primary key (workspace_id, id),
  unique (workspace_id, client_id, shop, uninstalled_by)
);

create index shopify_redactions_pending_idx on shopify_redactions (received_at)
  where done_at is null;

alter table shopify_redactions enable row level security;
alter table shopify_redactions force row level security;
create policy workspace_isolation on shopify_redactions
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on shopify_redactions to backcast_app;
-- The sweep finds requests not yet done in every workspace.
grant select on shopify_redactions to backcast_system;
