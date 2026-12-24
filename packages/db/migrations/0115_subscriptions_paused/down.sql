-- Back to 0106's statuses. Paused subscriptions go with what they hold: only Skio writes them, and
-- a backfill of its connections after migrating up again reads them back.
delete from wh.subscriptions where status = 'paused';
alter table wh.subscriptions drop constraint subscriptions_status_check;
alter table wh.subscriptions add constraint subscriptions_status_check
  check (status in ('active', 'cancelled', 'expired'));
