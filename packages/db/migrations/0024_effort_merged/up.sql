-- Set on an effort once a person merges campaigns into it, so removing a connection never deletes
-- an effort someone built, whatever campaigns it holds by then.
alter table efforts add column merged boolean not null default false;
-- Before this, a merge left no mark but more than one campaign on its effort (discovery makes one
-- effort per campaign), so those count as merged. A merge that brought no campaigns (an empty
-- effort merged into a discovered one) left no trace at all and can't be found here.
update efforts e set merged = true
where (select count(*) from effort_links l
       where l.workspace_id = e.workspace_id and l.effort_id = e.id) > 1;
