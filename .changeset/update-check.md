---
"@backcast/worker": minor
"@backcast/db": minor
"@backcast/core": minor
---

The worker checks GitHub's public releases once a day for a new Backcast version, sending nothing about the install, and emails workspace owners once about a security release newer than the one running, when email is set up. Set `BACKCAST_UPDATE_CHECK=off` to turn it off (migration 0058).

Upgrade: none
