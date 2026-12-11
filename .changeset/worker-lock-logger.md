---
"@backcast/worker": patch
---

The worker's database pools and advisory locks log through the worker's own logger, so a connection that ends is reported with `service: "worker"` rather than `service: "db"`.
