-- Gives backcast_system BYPASSRLS back where the migrating role may grant it, then drops the
-- policies. Where it may not (managed Postgres), the system role is left with no access across
-- workspaces until it is given BYPASSRLS some other way, as it was before 0034.
do $$
begin
  for attempt in 1..20 loop
    exit when not exists (
      select 1 from pg_catalog.pg_roles where rolname = 'backcast_system' and not rolbypassrls
    );
    begin
      alter role backcast_system bypassrls;
      exit;
    exception
      when insufficient_privilege then
        raise notice 'backcast_system was not given BYPASSRLS: % may not grant it. System tasks see no workspace until a role that may grants it.', current_user;
        exit;
      -- "tuple concurrently updated", from another database in the cluster changing it at once.
      when internal_error then
        if attempt = 20 then raise; end if;
        perform pg_catalog.pg_sleep(0.02 * attempt);
    end;
  end loop;
end $$;

do $$
declare
  t regclass;
begin
  for t in
    select p.polrelid::regclass
    from pg_catalog.pg_policy p
    join pg_catalog.pg_class c on c.oid = p.polrelid
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where p.polname = 'system_all' and n.nspname in ('public', 'raw', 'wh', 'agg')
  loop
    execute format('drop policy system_all on %s', t);
  end loop;
end $$;
