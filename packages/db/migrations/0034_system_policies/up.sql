-- backcast_system sees every workspace through a policy on each table instead of the BYPASSRLS
-- attribute (ADR 0001, amended). Managed Postgres (Amazon RDS, Cloud SQL, Azure) gives the
-- migrating role CREATEROLE but not BYPASSRLS, and only a role holding BYPASSRLS can grant it, so
-- the attribute made `migrate up` fail there.
--
-- The new access is added first and the old taken away after, in this one transaction, so the
-- system role never loses sight of a row. Partitions need no policy: rows are read and written
-- through the parent, whose policies apply, and partitions are never granted to anyone.
do $$
declare
  t regclass;
begin
  for t in
    select c.oid::regclass
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'raw', 'wh', 'agg')
      and c.relkind in ('r', 'p')
      and c.relrowsecurity
      and not c.relispartition
  loop
    execute format(
      'create policy system_all on %s to backcast_system using (true) with check (true)', t);
  end loop;
end $$;

-- Roles are cluster-wide. Where the migrating role may not change the attribute (managed Postgres,
-- where backcast_system never had it), say so and carry on: the policies above are what count.
do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'backcast_system' and rolbypassrls)
  then
    begin
      alter role backcast_system nobypassrls;
    exception when insufficient_privilege then
      raise notice 'backcast_system keeps BYPASSRLS: % may not change it. Its access now comes from the system_all policies, so nothing else is needed.', current_user;
    end;
  end if;
end $$;
