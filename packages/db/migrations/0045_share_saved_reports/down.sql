-- Links to saved reports go with the kind: the table before 0045 can't hold them.
delete from share_links where view_kind = 'saved_report';
alter table share_links drop constraint share_links_view_kind_check;
alter table share_links add constraint share_links_view_kind_check
  check (view_kind in ('brand_report', 'brand_overview'));
