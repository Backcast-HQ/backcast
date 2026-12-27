-- Before this there was no client: any role left would show them more, so they're removed.
delete from memberships where role = 'client';
delete from invitations where role = 'client';

do $$
declare
  p record;
begin
  for p in
    select polname, polrelid::regclass as t from pg_catalog.pg_policy
    where polname in ('client_scope', 'client_scope_update')
  loop
    execute format('drop policy %I on %s', p.polname, p.t);
  end loop;
end $$;
drop function app_is_client();

alter table invitations drop constraint invitations_scope_check;
alter table invitations add constraint invitations_scope_check check (all_brands or role = 'member');
alter table invitations drop constraint invitations_role_check;
alter table invitations add constraint invitations_role_check check (role in ('admin', 'member'));

alter table memberships drop constraint memberships_scope_check;
alter table memberships add constraint memberships_scope_check check (all_brands or role = 'member');
alter table memberships drop constraint memberships_role_check;
alter table memberships add constraint memberships_role_check
  check (role in ('owner', 'admin', 'member'));
