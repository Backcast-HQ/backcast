-- The scopes a login's sign-in granted, as the platform listed them, or null where it didn't say (a
-- pasted token, or a login added before this). Google's consent screen lets people untick scopes,
-- and Backcast asks it with include_granted_scopes, so its answer can hold fewer or more than were
-- asked for: Backcast keeps what came back and says which products it doesn't cover. Scope names
-- only, never a secret.
alter table logins add column granted_scopes text[];
