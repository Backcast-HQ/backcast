-- Drops post permalinks with what they hold (ADR 0054): the Instagram and TikTok connections read
-- them back as their syncs list those posts again after migrating up.
alter table wh.social_posts drop column permalink;
