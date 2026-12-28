-- The rows stay, since their tokens count toward the month's limit.
alter table ai_usage drop constraint ai_usage_one_asker, drop column plugin;
