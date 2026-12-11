-- Paid ad engagement on the ad facts (ADR 0023): video views, likes, comments, shares, follows and
-- the platform's own engagement total, per campaign and day. Null is "the platform doesn't report
-- it", never zero: Google and Meta leave them null for now, and TikTok has no engagement total.
alter table wh.ad_campaign_daily
  add column video_views bigint check (video_views >= 0),
  add column likes bigint check (likes >= 0),
  add column comments bigint check (comments >= 0),
  add column shares bigint check (shares >= 0),
  add column follows bigint check (follows >= 0),
  add column engagements bigint check (engagements >= 0);

-- History already loaded gets its counts from raw, where the TikTok and LinkedIn connectors have
-- landed them all along, with no call to either platform. The same fields the mappings read: a
-- sync's restatement window would refill only its last weeks.
update wh.ad_campaign_daily d
set video_views = (r.payload ->> 'videoPlays')::bigint,
    likes = (r.payload ->> 'likes')::bigint,
    comments = (r.payload ->> 'comments')::bigint,
    shares = (r.payload ->> 'shares')::bigint,
    follows = (r.payload ->> 'follows')::bigint
from raw.records r
join connections c on c.workspace_id = r.workspace_id and c.id = r.connection_id
where c.provider = 'tiktok-ads'
  and r.stream = 'campaign_report_daily'
  and r.workspace_id = d.workspace_id
  and r.connection_id = d.connection_id
  and r.date = d.date
  and r.payload ->> 'campaignId' = d.campaign_id;

update wh.ad_campaign_daily d
set video_views = (r.payload ->> 'videoViews')::bigint,
    likes = (r.payload ->> 'likes')::bigint,
    comments = (r.payload ->> 'comments')::bigint,
    shares = (r.payload ->> 'shares')::bigint,
    follows = (r.payload ->> 'follows')::bigint,
    engagements = (r.payload ->> 'engagements')::bigint
from raw.records r
join connections c on c.workspace_id = r.workspace_id and c.id = r.connection_id
where c.provider = 'linkedin-ads'
  and r.stream = 'campaign_report_daily'
  and r.workspace_id = d.workspace_id
  and r.connection_id = d.connection_id
  and r.date = d.date
  and r.payload ->> 'campaignId' = d.campaign_id;
