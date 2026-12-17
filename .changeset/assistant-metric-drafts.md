---
"@backcast/web": minor
"@backcast/ai": minor
"@backcast/core": minor
"@backcast/db": patch
"@backcast/docs": patch
---

The assistant can draft custom metrics for owners and admins (ADR 0037), from a metric template or its own steps. A draft changes nothing: it shows as a card under the answer, and the person opens it on the Fields page, changes anything in the builder, and accepts or discards it. It's checked as the builder checks a save, and the numbers in its name and summary are checked like an answer's. New read tool `list_metric_templates`.
