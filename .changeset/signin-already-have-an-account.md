---
"@backcast/web": minor
"@backcast/auth": patch
---

Continue with Google or Microsoft recognizes someone who already has an account (ADR 0065). Where the
account's address was never confirmed, a page asks for its password once, and both ways work from then
on. Someone who doesn't remember it goes on without: the account becomes theirs, and the old password
stops working. Where Microsoft hasn't checked whose the address is, the page asks for the password or
mails a link, and says the same whether or not there's an account.
