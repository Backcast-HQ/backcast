---
"@backcast/core": minor
"@backcast/semantic": minor
"@backcast/db": minor
"@backcast/web": minor
"@backcast/docs": minor
---

`POST /v1/query` takes `targets: true` and returns the targets set for the asked metrics on the client's engagements and efforts that run during the asked days, with every value in force then. What an API key may see is fixed when it's made: client-facing by default, so its answers only ever carry targets shared with the client; a key made for internal use also gets internal targets (ADR 0011).
