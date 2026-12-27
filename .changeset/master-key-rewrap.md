---
"@backcast/db": patch
"@backcast/worker": patch
"@backcast/docs": patch
---

Retire an old master key after a rotation: `backcast rewrap-keys` (`docker compose run --rm worker rewrap-keys`) re-wraps every workspace data key with the current `BACKCAST_MASTER_KEY`, after which the old key can come off `BACKCAST_MASTER_KEY_PREVIOUS`. The worker warns at startup while any data key is still wrapped by an earlier key.
