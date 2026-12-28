-- A sign-in nobody vouched for is one the release before never joined to an account, and with the
-- column gone nothing would tell it apart: a new password could no longer remove it. One that's its
-- account's only way in stays.
delete from accounts a where a.unvouched and exists (
  select 1 from accounts b where b.user_id = a.user_id and not b.unvouched);
alter table accounts drop column unvouched;
revoke update (revoked_at) on share_links from backcast_system;
