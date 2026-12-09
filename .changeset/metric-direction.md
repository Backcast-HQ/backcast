---
"@backcast/semantic": minor
"@backcast/web": patch
---

Metric direction is now `up`, `down` or `neutral` (it was `gte` or `lte`), and spend is neutral: whether more spend is good depends on the client. Overview tiles show a neutral metric's change as "up" or "down", without calling it better or worse. The catalog's direction is a default; views, reports and targets will be able to choose their own.
