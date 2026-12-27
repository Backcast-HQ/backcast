-- Links plugins made stay, unattributed: owners and admins still see and revoke them.
alter table share_links drop constraint share_links_one_maker, drop column plugin;
