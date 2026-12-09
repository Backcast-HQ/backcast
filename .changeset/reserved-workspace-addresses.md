---
"@backcast/web": patch
"@backcast/db": patch
---

With workspace subdomains on, a new workspace can't take an address that mail, DNS or browsers look up on their own (`www`, `mail`, `smtp`, `imap`, `pop`, `mx`, `ns1`, `ns2`, `autodiscover`, `autoconfig`, `localhost`, `wpad`). The workspace subdomains guide now says to use a domain set aside for workspaces, since the session cookie reaches every host under it. The migration runner's exports and numbering are documented as stable for a host workspace's own migrations.
