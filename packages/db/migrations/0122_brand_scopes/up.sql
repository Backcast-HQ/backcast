-- Brand scopes on memberships and invitations, enforced by row level security (ADR 0060).
--
-- A member has every brand of the workspace (all_brands, everyone until now) or only those listed
-- in membership_brands. An empty list means no brands. Owners and admins always have every brand.
alter table memberships add column all_brands boolean not null default true;
alter table memberships add constraint memberships_scope_check check (all_brands or role = 'member');
alter table invitations add column all_brands boolean not null default true;
alter table invitations add constraint invitations_scope_check check (all_brands or role = 'member');

create table membership_brands (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  user_id uuid not null,
  brand_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id, brand_id),
  foreign key (workspace_id, user_id) references memberships (workspace_id, user_id)
    on delete cascade,
  -- A deleted brand leaves every list; the last one to go leaves an empty list: no brands.
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);
create index membership_brands_brand on membership_brands (workspace_id, brand_id);

-- What the invitation gives, copied to membership_brands when it's accepted.
create table invitation_brands (
  workspace_id uuid not null references workspaces (id) on delete cascade,
  invitation_id uuid not null,
  brand_id uuid not null,
  primary key (workspace_id, invitation_id, brand_id),
  foreign key (workspace_id, invitation_id) references invitations (workspace_id, id)
    on delete cascade,
  foreign key (workspace_id, brand_id) references brands (workspace_id, id) on delete cascade
);

alter table membership_brands enable row level security;
alter table membership_brands force row level security;
create policy workspace_isolation on membership_brands
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on membership_brands to backcast_system using (true) with check (true);

alter table invitation_brands enable row level security;
alter table invitation_brands force row level security;
create policy workspace_isolation on invitation_brands
  using (workspace_id = app_workspace_id())
  with check (workspace_id = app_workspace_id());
create policy system_all on invitation_brands to backcast_system using (true) with check (true);

grant select, insert, delete on membership_brands to backcast_app;
grant select, insert on invitation_brands to backcast_app;
grant select, insert, update, delete on membership_brands, invitation_brands to backcast_system;

-- Whose transaction it is, and which brands it may read. withMember (packages/db/src/tenant.ts)
-- sets app.member_id with the workspace, before it reads anything, and app.brand_ids once it has
-- found the membership: '*' for every brand, or a uuid array. As with app.workspace_id, an earlier
-- transaction on a pooled connection leaves '' behind, so empty means unset.
create function app_member_id() returns uuid language sql stable parallel safe
  as $$ select nullif(current_setting('app.member_id', true), '')::uuid $$;

-- With no brands set: everything for a process that acts for the workspace (the worker, an API
-- key), and nothing for a member, whose scope should have been set. That's the case that matters:
-- a member's transaction that lost its scope reads no brand, never all of them.
create function app_all_brands() returns boolean language sql stable parallel safe
  as $$ select case
    when coalesce(current_setting('app.brand_ids', true), '') <> ''
      then current_setting('app.brand_ids', true) = '*'
    else coalesce(current_setting('app.member_id', true), '') = ''
  end $$;

create function app_brand_ids() returns uuid[] language sql stable parallel safe
  as $$ select case
    when coalesce(current_setting('app.brand_ids', true), '') in ('', '*') then '{}'::uuid[]
    else current_setting('app.brand_ids', true)::uuid[]
  end $$;

-- The member's own address, read through the policies on users: theirs is always there to them.
create function app_member_email() returns text language sql stable parallel safe
  as $$ select u.email from public.users u where u.id = public.app_member_id() $$;

-- The scope's connections: what decides a warehouse row, which names its connection, not its brand.
create function app_connection_ids() returns uuid[] language sql stable parallel safe
  as $$ select coalesce(array_agg(c.id), '{}'::uuid[]) from public.connections c
    where c.workspace_id = public.app_workspace_id()
      and c.brand_id = any (public.app_brand_ids()) $$;

-- The policies. Each is restrictive: Postgres adds it to workspace_isolation with AND, so it can
-- only take rows away. Each calls the functions in a sub-select, which runs once per query (an
-- initplan) rather than once per row, and not at all past app_all_brands() when that's true.

-- By column: a brand_id, else a connection_id, on every table that has one (raw and wh included).
-- A null brand_id matches no scope, so a key or a log row for every brand is hidden.
do $$
declare
  t record;
begin
  for t in
    select c.oid::regclass as name,
      exists (select 1 from pg_catalog.pg_attribute a
        where a.attrelid = c.oid and a.attname = 'brand_id' and not a.attisdropped) as brand
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'raw', 'wh', 'agg')
      and c.relkind in ('r', 'p') and not c.relispartition and c.relrowsecurity
      and exists (select 1 from pg_catalog.pg_attribute a
        where a.attrelid = c.oid and a.attname in ('brand_id', 'connection_id')
          and not a.attisdropped)
      -- Each of these has its own rule below.
      and c.oid <> all (array['custom_dimensions', 'custom_metrics', 'lookup_tables',
        'membership_brands', 'invitation_brands', 'ai_usage']::regclass[])
  loop
    if t.brand then
      execute format(
        'create policy brand_scope on %s as restrictive to backcast_app using (
          (select app_all_brands()) or brand_id = any ((select app_brand_ids())::uuid[]))', t.name);
    else
      execute format(
        'create policy brand_scope on %s as restrictive to backcast_app using (
          (select app_all_brands())
          or connection_id = any ((select app_connection_ids())::uuid[]))', t.name);
    end if;
  end loop;
end $$;

create policy brand_scope on brands as restrictive to backcast_app using (
  (select app_all_brands()) or id = any ((select app_brand_ids())::uuid[]));

-- ai_usage has none: it counts tokens against the workspace's monthly allowance, which someone
-- held to one brand must not see as unspent. It holds no names and no text.

-- Fields, custom metrics and lookups with no brand are the whole workspace's: everyone reads them,
-- since they decide what a brand's numbers mean, and only someone with every brand changes them.
-- So do a lookup's names and the change logs, which follow their parent.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('custom_dimensions',
        'brand_id is null or brand_id = any ((select app_brand_ids())::uuid[])',
        'brand_id = any ((select app_brand_ids())::uuid[])'),
      ('custom_metrics',
        'brand_id is null or brand_id = any ((select app_brand_ids())::uuid[])',
        'brand_id = any ((select app_brand_ids())::uuid[])'),
      ('lookup_tables',
        'brand_id is null or brand_id = any ((select app_brand_ids())::uuid[])',
        'brand_id = any ((select app_brand_ids())::uuid[])'),
      ('lookup_entries',
        'lookup_table_id in (select p.id from lookup_tables p)',
        'lookup_table_id in (select p.id from lookup_tables p where p.brand_id is not null)'),
      ('lookup_changes',
        'lookup_table_id in (select p.id from lookup_tables p)',
        'lookup_table_id in (select p.id from lookup_tables p where p.brand_id is not null)'),
      ('custom_metric_changes',
        'custom_metric_id in (select p.id from custom_metrics p)',
        'custom_metric_id in (select p.id from custom_metrics p where p.brand_id is not null)')
    ) as v (name, reads, writes)
  loop
    execute format('create policy brand_scope on %I as restrictive for select to backcast_app
      using ((select app_all_brands()) or %s)', r.name, r.reads);
    execute format('create policy brand_scope_insert on %I as restrictive for insert to backcast_app
      with check ((select app_all_brands()) or %s)', r.name, r.writes);
    execute format('create policy brand_scope_update on %I as restrictive for update to backcast_app
      using ((select app_all_brands()) or %s)', r.name, r.writes);
    execute format('create policy brand_scope_delete on %I as restrictive for delete to backcast_app
      using ((select app_all_brands()) or %s)', r.name, r.writes);
  end loop;
end $$;

-- Reached only through a parent: visible when the parent is.
do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('ai_messages', 'conversation_id', 'ai_conversations', 'id'),
      ('brand_note_changes', 'note_id', 'brand_notes', 'id'),
      ('connection_alert_emails', 'alert_id', 'connection_alerts', 'id'),
      ('report_versions', 'report_id', 'reports', 'id'),
      ('target_changes', 'target_id', 'targets', 'id'),
      ('target_versions', 'target_id', 'targets', 'id'),
      ('raw.live_ids', 'listing_id', 'raw.live_id_listings', 'id'),
      -- A saved login names an account, often a client's: only those a brand in scope uses.
      ('logins', 'id', 'connection_logins', 'login_id'),
      ('login_credentials', 'login_id', 'connection_logins', 'login_id')
    ) as v (child, child_key, parent, parent_key)
  loop
    execute format(
      'create policy brand_scope on %s as restrictive to backcast_app using (
        (select app_all_brands()) or %I in (select p.%I from %s p))',
      r.child, r.child_key, r.parent_key, r.parent);
  end loop;
end $$;

-- People. Someone held to some brands sees their own row, everyone with every brand, and whoever
-- shares a brand with them: another client's people would give away that the client exists. users
-- follows, since its workspace_members policy reads memberships as the same reader.
create policy brand_scope on membership_brands as restrictive for select to backcast_app using (
  (select app_all_brands())
  or user_id = (select app_member_id())
  or brand_id = any ((select app_brand_ids())::uuid[]));
create policy brand_scope on memberships as restrictive for select to backcast_app using (
  (select app_all_brands())
  or all_brands
  or user_id = (select app_member_id())
  or user_id in (select b.user_id from membership_brands b
    where b.workspace_id = app_workspace_id()));
-- They change only their own membership (their settings, and leaving), and nobody's brands.
create policy brand_scope_insert on memberships as restrictive for insert to backcast_app
  with check ((select app_all_brands()));
create policy brand_scope_update on memberships as restrictive for update to backcast_app
  using ((select app_all_brands()) or user_id = (select app_member_id()));
create policy brand_scope_delete on memberships as restrictive for delete to backcast_app
  using ((select app_all_brands()) or user_id = (select app_member_id()));
create policy brand_scope_insert on membership_brands as restrictive for insert to backcast_app
  with check ((select app_all_brands()));
create policy brand_scope_delete on membership_brands as restrictive for delete to backcast_app
  using ((select app_all_brands()));

-- The audit log names other brands, and what the people who work on them did. Reading only: a
-- change someone held to some brands makes themselves, leaving included, still writes its event.
create policy brand_scope on audit_events as restrictive for select to backcast_app
  using ((select app_all_brands()));

-- The workspace's own platform apps (a client id and a label) are often one client's, named for them.
create policy brand_scope on platform_apps as restrictive to backcast_app
  using ((select app_all_brands()));

-- An invited address, and a shop asking for a customer's data to be erased, can name a brand
-- outside the scope: only for someone with every brand.
-- Someone sees one to their own address, so leaving can revoke it (team.ts, revokeInvitesTo).
create policy brand_scope on invitations as restrictive for select to backcast_app
  using ((select app_all_brands()) or email = (select app_member_email()));
create policy brand_scope_insert on invitations as restrictive for insert to backcast_app
  with check ((select app_all_brands()));
create policy brand_scope_update on invitations as restrictive for update to backcast_app
  using ((select app_all_brands()) or email = (select app_member_email()));
create policy brand_scope_delete on invitations as restrictive for delete to backcast_app
  using ((select app_all_brands()));
create policy brand_scope on invitation_brands as restrictive to backcast_app
  using ((select app_all_brands()));
create policy brand_scope on shopify_redactions as restrictive to backcast_app
  using ((select app_all_brands()));
