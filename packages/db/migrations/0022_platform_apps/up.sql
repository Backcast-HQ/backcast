-- A workspace's own platform apps: the Meta and Shopify apps people sign in through, and Google Ads
-- developer tokens. Any number of each, so one app can serve every brand, or each brand can have
-- its own. The secret is sealed by the vault under `platform_app:<id>:secret` and only opened on
-- the server; the page shows the label and public id, never the secret.
create table platform_apps (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  id uuid not null unique,
  kind text not null check (kind in ('meta', 'shopify', 'google-ads')),
  label text not null check (length(label) between 1 and 100 and label = btrim(label)),
  -- The app's public id: Meta's app ID, Shopify's client ID. Null for a developer token, which has
  -- only the secret.
  client_id text check (
    client_id is null or (length(client_id) between 1 and 200 and client_id = btrim(client_id))
  ),
  constraint platform_apps_client_id_kind check ((kind = 'google-ads') = (client_id is null)),
  -- Vault ciphertext: tv1.<key version>.<sealed>. Never logged or sent to the browser.
  sealed text not null check (sealed ~ '^tv1\.[1-9][0-9]*\..+$'),
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (workspace_id, id),
  -- The same app added twice in one workspace would make two copies to keep in step.
  unique (workspace_id, kind, client_id),
  foreign key (workspace_id, created_by) references memberships (workspace_id, user_id)
    on delete set null (created_by)
);

alter table platform_apps enable row level security;
alter table platform_apps force row level security;
create policy workspace_isolation on platform_apps
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());

grant select, insert, update, delete on platform_apps to backcast_app;
