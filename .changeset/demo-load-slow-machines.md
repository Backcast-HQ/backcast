---
"@backcast/web": patch
"@backcast/worker": patch
"@backcast/demo": patch
"@backcast/db": patch
---

The quick start loads its demo safely on slow machines. A demo load that runs past five minutes is
no longer given up on and started again from the beginning: the running load keeps its job alive,
and a retry waits for a load still in progress and then finds the demo loaded instead of loading
it a second time.
