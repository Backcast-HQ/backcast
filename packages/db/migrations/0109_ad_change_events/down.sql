-- Drops campaign changes and settings snapshots (ADR 0053) with what they hold. A change log
-- reaches back only so far (Google's 30 days), so changes before then don't come back on a re-sync.
drop index wh.ad_daily_served;
drop table wh.ad_settings_snapshot;
drop table wh.ad_change_events;
