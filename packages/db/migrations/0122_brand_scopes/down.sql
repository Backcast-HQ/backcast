-- Going back leaves no way to hold anyone to some brands, so the people and invitations that were
-- are removed rather than quietly given every brand. Invite them again after.
delete from memberships where not all_brands;
delete from invitations where not all_brands;

do $$
declare
  p record;
begin
  for p in
    select polname, polrelid::regclass as t from pg_catalog.pg_policy
    where polname in
      ('brand_scope', 'brand_scope_insert', 'brand_scope_update', 'brand_scope_delete')
  loop
    execute format('drop policy %I on %s', p.polname, p.t);
  end loop;
end $$;

drop table invitation_brands;
drop table membership_brands;
drop function app_connection_ids();
drop function app_member_email();
drop function app_brand_ids();
drop function app_all_brands();
drop function app_member_id();

alter table invitations drop constraint invitations_scope_check;
alter table invitations drop column all_brands;
alter table memberships drop constraint memberships_scope_check;
alter table memberships drop column all_brands;
