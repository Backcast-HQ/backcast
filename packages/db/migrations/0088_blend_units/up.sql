-- A blend's unit (ADR 0044, Stack B step 4): what its value is in, so it's formatted as a
-- connector's metric is. A calculated blend's quotient or product has no unit of its own parts,
-- so the team chooses one, and a calculated blend must have one. A sum or a ratio has the one its
-- parts give; the semantic layer works it out when one is saved, and existing ones are filled in
-- here from their parts.
alter table blends
  add column unit text check (unit in ('count', 'currency', 'percent', 'ratio', 'seconds'));

-- A part's unit, from the metric catalog as it stands when this runs: a sum or ratio blend's parts
-- are inputs (never rates), and every input not listed here counts. A sheet's or file's column
-- (`custom.`) has no currency, so it counts too.
create temporary table blend_part_units (metric text primary key, unit text not null);
insert into blend_part_units (metric, unit)
select metric, 'currency' from unnest(array[
  'spend', 'revenue', 'gross_sales', 'discounts', 'returns', 'taxes', 'shipping', 'total_sales',
  'new_customer_revenue', 'returning_customer_revenue', 'keyed_revenue', 'email_conversion_value',
  'web_total_revenue', 'web_purchase_revenue', 'event_value', 'item_revenue',
  'listing_conversion_value', 'pipeline_created', 'won_revenue', 'ad_conversion_value',
  'all_conversion_value', 'cart_revenue'
]) as metric
union all
select 'engagement_seconds', 'seconds';

-- The unit of a sourced part such as `spend@meta-ads`.
create function pg_temp.part_unit(part text) returns text language sql stable as $$
  select coalesce(
    (select unit from blend_part_units where metric = split_part(part, '@', 1)),
    'count'
  )
$$;

-- A sum: its parts' unit. A ratio times 100: a percent. An amount over anything else (spend over
-- orders): an amount. Any other ratio (revenue over spend): a plain ratio.
update blends set unit = case
  when definition ->> 'kind' = 'sum' then pg_temp.part_unit(definition -> 'parts' ->> 0)
  when definition ->> 'kind' = 'ratio' and (definition ->> 'multiplier')::numeric = 100
    then 'percent'
  when definition ->> 'kind' = 'ratio'
    and pg_temp.part_unit(definition -> 'numerator' ->> 0) = 'currency'
    and pg_temp.part_unit(definition -> 'denominator' ->> 0) <> 'currency'
    then 'currency'
  else 'ratio'
end
where definition ->> 'kind' in ('sum', 'ratio');

-- A calculated blend always says what it's in.
alter table blends add constraint blends_calculated_unit
  check (definition ->> 'kind' <> 'calculated' or unit is not null);

drop function pg_temp.part_unit(text);
drop table blend_part_units;
