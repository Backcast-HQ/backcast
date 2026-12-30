---
"@backcast/web": minor
---

With `BACKCAST_EMAIL_VERIFICATION=on`, the link in the email opens a page that asks for the account's
password, which confirms the address and signs in (ADR 0065). Opening the link alone confirms nothing.
Someone who didn't make the account can set a password of their own there instead, which ends the one it
was made with.
