-- When an invitation was emailed, if it was. The hourly caps on invitation emails count these, so
-- invitations made without email (link only, over a cap, or a send that failed) use none of them.
alter table invitations add column emailed_at timestamptz;
create index invitations_emailed_at_idx on invitations (emailed_at) where emailed_at is not null;
