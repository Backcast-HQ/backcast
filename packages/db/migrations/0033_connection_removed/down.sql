-- A connection a person removed stays removed: without the column it would come back, so it goes
-- now, with whatever of its data is left (its foreign keys cascade).
delete from connections where removed_at is not null;
alter table connections drop column removed_at;
