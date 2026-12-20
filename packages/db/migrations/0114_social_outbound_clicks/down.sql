-- Drops outbound clicks with what they hold (ADR 0050): a re-sync of the TikTok and Pinterest
-- connections after migrating up again reads them back, within each platform's look-back.
alter table wh.social_account_daily drop column outbound_clicks;
