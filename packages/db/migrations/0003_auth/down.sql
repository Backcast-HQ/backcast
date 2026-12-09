drop table verifications;
drop table accounts;
drop table sessions;
alter table users
  drop column updated_at,
  drop column image,
  drop column email_verified,
  alter column id drop default;
