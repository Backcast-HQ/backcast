-- Credentials now live on logins (ADR 0010): login_credentials replaces connection_credentials.
-- No connector has shipped, so there is nothing to move.
drop table connection_credentials;
