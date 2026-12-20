-- Product reviews are kept whole (ADR 0047, amended at build): the running totals,
-- reviews_total and review_rating, add up every review since the first, so dropping an old month
-- of wh.review_daily or wh.review_product_daily would lower them in months still kept.
-- drop_expired_partition refuses both, as the retention job's own list does. Otherwise as 0106.
create or replace function public.drop_expired_partition(partition_name text, cutoff date)
  returns table (parent text, range_from date, range_to date, row_estimate bigint)
  language plpgsql
  security definer
  set search_path = pg_catalog, pg_temp
  -- pg_get_expr writes bounds in the session's date style: fix it so the check below is exact.
  set datestyle = 'ISO, YMD'
  -- Detaching needs the parent to itself for a moment, and while it waits every later read and
  -- write of the table queues behind it: give up after two seconds (55P03) and let the job retry,
  -- rather than stall dashboards behind a long read. DETACH ... CONCURRENTLY would need no such
  -- lock, but can't run inside a function or a transaction.
  set lock_timeout = '2s'
as $$
declare
  schema_name text;
  table_name text;
  part_oid oid;
  estimate bigint;
  bound text;
  parent_oid oid;
  parent_name text;
  month date;
  floor_cutoff date;
begin
  if partition_name is null
     or partition_name !~ '^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*_p[0-9]{6}$' then
    raise exception 'not a schema-qualified monthly partition name: %', partition_name;
  end if;
  schema_name := pg_catalog.split_part(partition_name, '.', 1);
  table_name := pg_catalog.split_part(partition_name, '.', 2);
  if schema_name not in ('raw', 'wh', 'agg') then
    raise exception '% is not in a warehouse schema', partition_name;
  end if;

  -- reltuples is -1 for a table never vacuumed or analyzed: the estimate is unknown (null).
  select c.oid,
         case when c.reltuples < 0 then null else c.reltuples::bigint end,
         pg_catalog.pg_get_expr(c.relpartbound, c.oid)
    into part_oid, estimate, bound
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = schema_name and c.relname = table_name and c.relkind = 'r'
      and c.relispartition;
  if part_oid is null then
    raise exception '% is not a partition', partition_name;
  end if;

  select p.oid, p.relname into parent_oid, parent_name
    from pg_catalog.pg_inherits i
    join pg_catalog.pg_class p on p.oid = i.inhparent
    join pg_catalog.pg_namespace pn on pn.oid = p.relnamespace
    where i.inhrelid = part_oid and p.relkind = 'p' and pn.nspname = schema_name;
  if parent_oid is null
     or table_name <> parent_name || '_p' || pg_catalog.right(table_name, 6) then
    raise exception '% is not a monthly partition of a warehouse table', partition_name;
  end if;

  -- CRM deals and subscriptions are kept whole (ADR 0025, amended at build; ADR 0048): each counts
  -- on the day it was created and closes or is canceled months later, so no month of them is ever
  -- dropped.
  if schema_name = 'wh' and parent_name in ('crm_deals', 'subscriptions', 'review_daily', 'review_product_daily') then
    raise exception '% is kept whole: retention never drops it', partition_name;
  end if;

  month := pg_catalog.to_date(pg_catalog.right(table_name, 6), 'YYYYMM');
  if pg_catalog.to_char(month, 'YYYYMM') <> pg_catalog.right(table_name, 6)
     or bound is distinct from pg_catalog.format('FOR VALUES FROM (%L) TO (%L)',
       month, (month + interval '1 month')::date) then
    raise exception '% does not hold exactly the month its name says', partition_name;
  end if;

  floor_cutoff := (pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC')
    - interval '12 months')::date;
  if cutoff is null or cutoff > floor_cutoff then
    raise exception 'cutoff % would drop inside the 13 months always kept (from %)',
      cutoff, floor_cutoff;
  end if;
  if (month + interval '1 month')::date > cutoff then
    raise exception '% is not entirely before %', partition_name, cutoff;
  end if;

  -- Takes turns with ensure_month_partitions on the same parent, which takes this lock too.
  perform pg_catalog.pg_advisory_xact_lock(parent_oid::bigint);
  -- Detach first: dropping the table that's left then touches only it, not the parent. Both are
  -- catalog changes of a few milliseconds, and the files go when the transaction commits.
  execute pg_catalog.format('alter table %I.%I detach partition %I.%I',
    schema_name, parent_name, schema_name, table_name);
  execute pg_catalog.format('drop table %I.%I', schema_name, table_name);

  parent := schema_name || '.' || parent_name;
  range_from := month;
  range_to := (month + interval '1 month')::date;
  row_estimate := estimate;
  return next;
end;
$$;
