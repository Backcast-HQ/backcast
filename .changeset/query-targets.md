---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": minor
---

`POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the brand's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: shared targets only by default, so its answers never carry internal ones; a key made for internal use also gets internal targets (ADR 0011).
