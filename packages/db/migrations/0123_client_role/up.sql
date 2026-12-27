-- The client role (ADR 0060): someone the team reports to, who reads their brands' published work
-- and changes nothing. withMember refuses a client unless its caller lets one in, and then the
-- transaction is read-only; this is the third layer, what a client can't see whatever is asked.
alter table memberships drop constraint memberships_role_check;
alter table memberships add constraint memberships_role_check
  check (role in ('owner', 'admin', 'member', 'client'));
-- Owners and admins always have every brand, and a client never does.
alter table memberships drop constraint memberships_scope_check;
alter table memberships add constraint memberships_scope_check
  check (case role when 'member' then true when 'client' then not all_brands else all_brands end);

alter table invitations drop constraint invitations_role_check;
alter table invitations add constraint invitations_role_check
  check (role in ('admin', 'member', 'client'));
alter table invitations drop constraint invitations_scope_check;
alter table invitations add constraint invitations_scope_check
  check (case role when 'member' then true when 'client' then not all_brands else all_brands end);

-- Whether the transaction is a client's. withMember sets app.member_role with the brands (0122); a
-- member's transaction without one reads as a client's, the least anyone gets.
create function app_is_client() returns boolean language sql stable parallel safe
  as $$ select coalesce(current_setting('app.member_id', true), '') <> ''
    and coalesce(nullif(current_setting('app.member_role', true), ''), 'client') = 'client' $$;

-- Every table the app role can touch says what a client sees of it, or is on the short list in
-- brand-scope-policies.test.ts of those a client reads as anyone with their brands does: the
-- brands, their connections (which the semantic layer needs), fields, efforts and warehouse rows.

-- Nothing at all.
do $$
declare
  t text;
begin
  foreach t in array array[
    -- The way into the workspace, and who has it.
    'api_keys', 'share_links', 'invitation_brands', 'operate_as_sessions',
    -- Credentials and what connects.
    'logins', 'login_credentials', 'connection_logins', 'platform_apps', 'workspace_keys',
    'hidden_connectors', 'ai_settings',
    -- The assistant's.
    'ai_conversations', 'ai_messages', 'ai_drafts', 'ai_usage',
    -- How the team works: syncs, alerts, logs, templates, and who changed what.
    'connection_alerts', 'connection_alert_emails', 'sync_runs', 'query_logs', 'report_templates',
    'brand_note_changes', 'target_changes', 'custom_metric_changes', 'lookup_changes',
    -- Data as it landed, and requests to erase it.
    'raw.records', 'raw.live_id_listings', 'raw.live_ids', 'shopify_redactions',
    'pseudonym_erasures'
  ] loop
    execute format('create policy client_scope on %s as restrictive to backcast_app
      using (not (select app_is_client()))', t::regclass);
  end loop;
end $$;

-- An invitation only to their own address, so leaving can revoke it, as in 0122.
create policy client_scope on invitations as restrictive to backcast_app
  using (not (select app_is_client()) or email = (select app_member_email()));

-- The audit log, to read: a client's own leaving still writes its event (0122 says the same of
-- someone held to some brands).
create policy client_scope on audit_events as restrictive for select to backcast_app
  using (not (select app_is_client()));

-- What the team shares with those it reports to (ADR 0011, 0053). target_versions follow their
-- target, through brand_scope (0122).
create policy client_scope on targets as restrictive to backcast_app
  using (not (select app_is_client()) or visibility = 'shared');
create policy client_scope on brand_notes as restrictive to backcast_app
  using (not (select app_is_client()) or (shared and deleted_at is null));

-- Reports once published, and of their versions only the published one: never a draft's history.
create policy client_scope on reports as restrictive to backcast_app
  using (not (select app_is_client()) or published_version is not null);
create policy client_scope on report_versions as restrictive to backcast_app
  using (not (select app_is_client()) or (report_id, version) in (
    select r.id, r.published_version from reports r));

-- Themselves, and no one else: not their name (users follows memberships), nor their brands. They
-- may delete their membership, which is leaving, and never change it.
create policy client_scope on memberships as restrictive to backcast_app
  using (not (select app_is_client()) or user_id = (select app_member_id()));
create policy client_scope_update on memberships as restrictive for update to backcast_app
  using (not (select app_is_client()));
create policy client_scope on membership_brands as restrictive to backcast_app
  using (not (select app_is_client()) or user_id = (select app_member_id()));
