-- Drops the post snapshots (ADR 0052) with what they hold. A snapshot is what a post's counters
-- were on the day read, so a re-sync after migrating up again starts each post's history afresh.
drop table wh.social_post_snapshot;
