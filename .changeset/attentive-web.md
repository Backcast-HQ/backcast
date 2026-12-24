---
"@backcast/worker": minor
"@backcast/web": minor
"@backcast/docs": patch
---

Connect Attentive, in beta (issue #330, ADR 0055). Paste the brand's SFTP host, username, and password or private key (and, optionally, the server's host key fingerprint) under **Add a connection**; the login's one account is listed to pick, and the connection counts the brand's reporting days and takes its reporting currency. The worker syncs it about every 6 hours. Integrations lists Attentive as a connector, no longer **No API yet**; Postscript stays **No API yet**, linking #331. The docs' connector table marks Attentive Beta, and ADR 0055 records what was built.

Upgrade: none.
