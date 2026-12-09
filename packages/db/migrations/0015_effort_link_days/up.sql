-- Each link keeps its object's first and last day of data, so an effort linked to objects on
-- several connections gets its dates from all of them, whichever connection synced last.
alter table effort_links
  add column first_day date,
  add column last_day date,
  add check (first_day is null or last_day is null or first_day <= last_day);
