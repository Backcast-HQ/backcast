-- The counts stay in raw, so going up again refills them.
alter table wh.ad_campaign_daily
  drop column video_views,
  drop column likes,
  drop column comments,
  drop column shares,
  drop column follows,
  drop column engagements;
