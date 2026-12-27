-- A share link a plugin made (ADR 0059): `plugin` is its name, so the plugin can revoke its own
-- links and no others, and the team sees who made each one. A link has a member who made it or a
-- plugin, never both. A plugin's link has no membership to end with (ADR 0020, "Amended at
-- build"): an owner or admin, the plugin, or its expiry ends it, and it goes with its report,
-- brand or workspace as every link does.
alter table share_links
  add column plugin text
    constraint share_links_plugin_check check (plugin is null or length(plugin) between 1 and 214),
  add constraint share_links_one_maker check (plugin is null or created_by is null);
