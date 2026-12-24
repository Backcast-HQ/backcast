-- Subscriptions from Skio (ADR 0057): a paused subscription is neither active nor canceled, so
-- wh.subscriptions.status takes 'paused' beside Recharge's values. A pause isn't churn, and the
-- snapshot counts active subscriptions only. Postgres applies the check to every partition and
-- checks the rows already there, which all pass: nothing wrote 'paused' before.
alter table wh.subscriptions drop constraint subscriptions_status_check;
alter table wh.subscriptions add constraint subscriptions_status_check
  check (status in ('active', 'cancelled', 'expired', 'paused'));
