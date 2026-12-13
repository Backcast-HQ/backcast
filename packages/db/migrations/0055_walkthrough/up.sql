-- When each person closed the first-login walkthrough (issue #185): null until they do, so it opens
-- by itself on their first visit to a workspace, once. It's a person's own, not a workspace's: the
-- users table's self policy lets backcast_app read and write only the signed-in person's row, under
-- app.user_id (TenantDatabase.withUser), with the grants it already has.
--
-- Everyone who has an account already has found their way around: they're marked as having seen
-- it, and can still open it from the menu's "How Backcast works".
alter table users add column walkthrough_seen_at timestamptz;
update users set walkthrough_seen_at = now();
