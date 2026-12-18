-- A dimension pick's family metrics (ADR 0044, Stack A step 5): the standard metrics its family
-- lands with every picked dimension, by the Backcast catalog key each is in the connector's
-- standard stream, to the platform's id its long rows carry (`{"event_count": "eventCount"}`). A
-- query grouped by the dimension reads a standard metric such as `event_count@ga4` from the
-- pick's rows through it. Written from the connector's families when a pick is saved; a metric
-- pick, which lands by its family's base dimensions, has none.
alter table connection_field_picks
  add column family_metrics jsonb not null default '{}'
    check (jsonb_typeof(family_metrics) = 'object');
