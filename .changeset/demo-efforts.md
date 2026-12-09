---
"@backcast/demo": minor
---

Loading the demo now turns its campaigns and flows into efforts, as the worker does after each sync (ADR 0011), so the goals screens have something to show. A reload makes none twice and keeps any engagements set on them. `demoLoaded` also needs those efforts, so a demo loaded before this change loads once more on the next boot.
