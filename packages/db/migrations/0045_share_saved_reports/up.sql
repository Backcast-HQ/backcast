-- A share link can open a saved report (ADR 0020's `saved_report` kind, ADR 0019's draft and
-- publish amendment): `view_id` names the report, of the link's brand, and the link always shows
-- its latest published version. The app checks the report when a link is made and every time it
-- opens, so a report deleted later leaves a link that no longer opens. Brand-level kinds stay, so
-- links already sent keep working until they're revoked.
alter table share_links drop constraint share_links_view_kind_check;
alter table share_links add constraint share_links_view_kind_check
  check (view_kind in ('brand_report', 'brand_overview', 'saved_report'));
