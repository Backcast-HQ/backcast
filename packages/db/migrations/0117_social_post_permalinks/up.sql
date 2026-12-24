-- Post permalinks (ADR 0054): the address the platform itself gives for a post (Instagram's media
-- `permalink`, organic TikTok's `share_url`), never one Backcast builds. Null where the platform
-- gives none (Facebook, YouTube and LinkedIn links are built from the post's id) and on posts that
-- landed before this column, until a sync reads them again. Stored as data: the Posts tab links to
-- it only when its host is the post's own platform.
alter table wh.social_posts
  add column permalink text
    check (permalink like 'https://%' and length(permalink) <= 2048);
