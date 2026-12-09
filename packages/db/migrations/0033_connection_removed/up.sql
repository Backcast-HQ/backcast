-- Set when a person removes a connection. It leaves every page, report and sync at once, and a
-- worker job deletes the data it synced in batches, then the connection itself (issue #25). The
-- warehouse's foreign keys are unchanged: its rows go before the connection does. A removed
-- connection never loads data or answers a query again.
alter table connections add column removed_at timestamptz;
alter table connections add constraint connections_removed_off
  check (removed_at is null or (not enabled and not in_reports));

-- The sweep finds removals whose purge hasn't finished.
create index connections_removed_idx on connections (removed_at) where removed_at is not null;
