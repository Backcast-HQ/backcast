---
"@backcast/web": minor
---

**Your account**, at the foot of the menu, lists the ways someone signs in: their password, Google and
Microsoft (ADR 0065). They can add one, change or remove it, but never the last that works. Changing a
password asks for the current one, and signs them out everywhere else.
