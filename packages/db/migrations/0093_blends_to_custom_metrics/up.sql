-- Blends become custom metrics (ADR 0045, Decision 3). Each blend is copied into custom_metrics
-- as a custom metric across sources (no source, asked for as `metric.<key>`), every saved
-- `blend.<key>` is rewritten to `metric.<key>`, and the blend tables go.
--
-- - A sum adds its parts, left to right; a ratio divides its numerator's sum by its
--   denominator's, times its multiplier (left out when it's 1); a calculated blend keeps its tree.
--   A custom metric's tree calculates or filters at its root, so a lone part is times 1.
-- - It keeps its brand (or none, for a workspace template), key, label, unit, direction, archive
--   state, and who made and changed it and when. A blend's unit was filled in by 0088; one without
--   is a ratio.
-- - Its change log becomes one `created` entry with its definition as it stands (and `archived`
--   when it is): a blend's log recorded parts added and removed, which a custom metric's log has no
--   shape for.
-- - A blend whose key a custom metric of the same brand already has isn't copied (the two shared
--   one key space, so none should); what read it shows "pick a metric".
--
-- Every table here forces row level security, so each statement that reads or writes another
-- workspace's rows runs with the force lifted, as 0089 does: a migrator without BYPASSRLS would
-- otherwise see nothing.

create function pg_temp.metric_node(key text) returns jsonb language sql immutable as $$
  select jsonb_build_object('kind', 'metric', 'key', key)
$$;

-- The parts added left to right; null for none.
create function pg_temp.added(parts jsonb) returns jsonb language plpgsql immutable as $$
declare
  tree jsonb;
  part text;
begin
  for part in select value from jsonb_array_elements_text(parts) loop
    if tree is null then
      tree := pg_temp.metric_node(part);
    else
      tree := jsonb_build_object(
        'kind', 'calculated', 'op', 'add', 'left', tree, 'right', pg_temp.metric_node(part)
      );
    end if;
  end loop;
  return tree;
end
$$;

create function pg_temp.calculated(op text, l jsonb, r jsonb) returns jsonb language sql immutable as $$
  select jsonb_build_object('kind', 'calculated', 'op', op, 'left', l, 'right', r)
$$;

-- A blend's definition as a custom metric's tree.
create function pg_temp.as_tree(def jsonb) returns jsonb language plpgsql immutable as $$
declare
  tree jsonb;
begin
  if def ->> 'kind' = 'calculated' then
    tree := def -> 'definition';
  elsif def ->> 'kind' = 'sum' then
    tree := pg_temp.added(def -> 'parts');
  else
    tree := pg_temp.calculated(
      'divide', pg_temp.added(def -> 'numerator'), pg_temp.added(def -> 'denominator')
    );
    if (def ->> 'multiplier')::numeric <> 1 then
      tree := pg_temp.calculated(
        'multiply', tree, jsonb_build_object('kind', 'number', 'value', (def -> 'multiplier'))
      );
    end if;
  end if;
  if tree ->> 'kind' = 'metric' then
    tree := pg_temp.calculated('multiply', tree, jsonb_build_object('kind', 'number', 'value', 1));
  end if;
  return tree;
end
$$;

-- Every `"blend.<key>"` in a JSON value, as `"metric.<key>"`.
create function pg_temp.rewritten(value jsonb) returns jsonb language sql immutable as $$
  select regexp_replace(value::text, '"blend\.([a-z][a-z0-9_]{0,62})"', '"metric.\1"', 'g')::jsonb
$$;

alter table blends no force row level security;
alter table custom_metrics no force row level security;
alter table custom_metric_changes no force row level security;
alter table reports no force row level security;
alter table report_versions no force row level security;
alter table report_templates no force row level security;
alter table targets no force row level security;

create temporary table copied on commit drop as
select b.*, pg_temp.rewritten(pg_temp.as_tree(b.definition)) as tree
from blends b
where not exists (
  select 1 from custom_metrics m
  where m.workspace_id = b.workspace_id
    and m.brand_id is not distinct from b.brand_id
    and m.key = b.key
);

insert into custom_metrics (
  workspace_id, id, brand_id, key, source, label, unit, direction, definition, archived_at,
  created_by, updated_by, created_at, updated_at
)
select
  workspace_id, id, brand_id, key, null, label, coalesce(unit, 'ratio'), direction, tree,
  archived_at, created_by, updated_by, created_at, updated_at
from copied;

insert into custom_metric_changes (
  workspace_id, id, custom_metric_id, action, detail, changed_by, changed_at
)
select
  workspace_id, gen_random_uuid(), id, 'created',
  jsonb_build_object(
    'action', 'created',
    'metric', jsonb_build_object(
      'label', label, 'unit', coalesce(unit, 'ratio'), 'direction', direction, 'definition', tree
    )
  ),
  created_by, created_at
from copied
union all
select
  workspace_id, gen_random_uuid(), id, 'archived', '{"action": "archived"}', updated_by,
  archived_at
from copied
where archived_at is not null;

-- What read a blend reads the custom metric now.
update custom_metrics set definition = pg_temp.rewritten(definition)
where definition::text ~ '"blend\.';
update custom_metric_changes set detail = pg_temp.rewritten(detail)
where detail::text ~ '"blend\.';
update reports set definition = pg_temp.rewritten(definition)
where definition::text ~ '"blend\.';
update reports set locked_definition = pg_temp.rewritten(locked_definition)
where locked_definition::text ~ '"blend\.';
update report_versions set definition = pg_temp.rewritten(definition)
where definition::text ~ '"blend\.';
update report_templates set definition = pg_temp.rewritten(definition)
where definition::text ~ '"blend\.';
update targets set metric_key = 'metric.' || substr(metric_key, length('blend.') + 1)
where metric_key ~ '^blend\.';

alter table blends force row level security;
alter table custom_metrics force row level security;
alter table custom_metric_changes force row level security;
alter table reports force row level security;
alter table report_versions force row level security;
alter table report_templates force row level security;
alter table targets force row level security;

-- A target's key is never a blend's now.
alter table targets drop constraint targets_metric_key_check;
alter table targets add constraint targets_metric_key_check check (
  metric_key ~ '^[a-z][a-z0-9_]{0,63}(@[a-z][a-z0-9-]{0,62}[a-z0-9])?$'
  or metric_key ~ '^custom\.[^@[:space:]]{1,64}@[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  or metric_key ~ '^metric\.[a-z][a-z0-9_]{0,62}(@([a-z][a-z0-9-]{0,62}[a-z0-9]|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))?$'
  or metric_key ~ '^field\.[a-z0-9_][a-z0-9_.]{0,63}@[a-z][a-z0-9-]{0,62}[a-z0-9]$'
);

drop table blend_changes;
drop table blends;

drop function pg_temp.rewritten(jsonb);
drop function pg_temp.as_tree(jsonb);
drop function pg_temp.calculated(text, jsonb, jsonb);
drop function pg_temp.added(jsonb);
drop function pg_temp.metric_node(text);
