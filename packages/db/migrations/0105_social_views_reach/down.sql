-- Drops Meta's organic reach and the three columns with what they hold (ADR 0046): a re-sync of
-- the Facebook Page and Instagram connections after migrating up again reads them back.
drop table wh.social_reach;
alter table wh.social_account_daily
  drop column platform_engagements,
  drop column saves,
  drop column views;
