-- TikTok and LinkedIn developer apps become workspace apps, like Meta's: any number per workspace,
-- each with its public id (TikTok's app ID, LinkedIn's client ID) and its secret sealed. People
-- sign in through one to connect TikTok advertisers and LinkedIn ad accounts.
alter table platform_apps drop constraint platform_apps_kind_check;
alter table platform_apps
  add constraint platform_apps_kind_check
  check (kind in ('google', 'meta', 'shopify', 'tiktok', 'linkedin', 'google-ads'));
