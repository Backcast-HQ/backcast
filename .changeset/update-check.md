---
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/core": minor
"@backcast/web": minor
---

Backcast tells you when a new version is out. Once a day the worker checks GitHub's public releases, sending nothing about the install (migration 0058). Owners and admins then see a notice when a newer release is out, with links to its release notes and the upgrade guide. A release after a security fix shows as a warning that can only be put off until the next day, and workspace owners get one email about it when email is set up. Set `BACKCAST_UPDATE_CHECK=off` to turn the check and the notice off.

Upgrade: none
