-- Who asked for AI text, when it was a plugin and not a person (ADR 0059): its name, so the
-- workspace's usage says what each used and each has a rate of its own. Never both.
alter table ai_usage
  add column plugin text
    constraint ai_usage_plugin_check check (plugin is null or length(plugin) between 1 and 214),
  add constraint ai_usage_one_asker check (plugin is null or user_id is null);
