-- The newest reporting day a stream's syncs have made complete: the day before a clean run
-- started, less the source's reporting lag, in the zone the stream's days are in. The query API
-- reports a client complete only through the oldest of these across the streams it reads.
-- Null until a clean run sets it; it never moves back.
alter table sync_state add column complete_through date;
