---
"@backcast/web": minor
"@backcast/core": minor
---

MCP names sources and blends (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. With a brand, `list_metrics` gives each metric the sources the brand has for it, and lists the brand's sources and its blends with their parts. `target_pacing` names each target's source, gives a blend's target its parts and their values, and says in words why a target on several sources added together isn't measured. The server's instructions and the tools' descriptions say Backcast never adds sources together on its own, and that a blend is the team's, with its parts. Every new field is optional, and with the flag off the tools answer as before.
