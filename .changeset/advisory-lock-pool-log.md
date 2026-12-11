---
"@backcast/db": patch
---

An advisory lock's connection that ends is now logged as a warning instead of passing silently: an idle one (it's replaced on next use), and one that ends while the lock is held, which means the work it guards is no longer serialized.
