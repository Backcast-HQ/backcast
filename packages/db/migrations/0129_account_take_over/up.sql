-- What an address's owner needs to take over an account someone else may have made with it
-- (ADR 0065): every key and link the account made is revoked in the same transaction as its old ways
-- in, in every workspace. backcast_system could already revoke API keys and invitations; share links
-- it could only read (0036). Only the one column.
grant update (revoked_at) on share_links to backcast_system;

-- A Microsoft (or Google) sign-in whose provider didn't vouch for the address: the account's password
-- joined it, or a link mailed to the address, which shows who had either for a moment and not who the
-- Microsoft account belongs to. Any new password removes it. Better Auth, which owns the table, doesn't
-- know the column: what it adds to an existing account itself is always vouched for, so false.
alter table accounts add column unvouched boolean not null default false;

-- Until now a host's own rule could let one make an account, whose address then stayed unconfirmed.
update accounts a set unvouched = true
  from users u
  where u.id = a.user_id and a.provider_id = 'microsoft' and not u.email_verified;
