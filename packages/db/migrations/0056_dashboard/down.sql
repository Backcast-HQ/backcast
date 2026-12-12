-- The Dashboard goes back to being an ordinary report on its brand's Reports list.
drop index reports_one_dashboard;
alter table reports drop column dashboard;
