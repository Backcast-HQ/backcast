---
"@backcast/auth": minor
"@backcast/db": minor
"@backcast/web": minor
---

A new install's first account now needs a one-time setup code. Until now whoever reached the sign-up page first became the owner, and a public domain shows up in certificate logs minutes after it gets a certificate, so a scanner could claim an install before its operator. While there are no accounts, the web app prints a fresh code to its log each time it starts (`docker compose logs web`, or the quick start's own output), keeps only a hash of it, and the sign-up page asks for it. It works once, and stops working when the first account exists; restart the web app to print a new one. Invitations work as before, and a plugin's own sign-up rule replaces the code along with the rest of the core's rule.
