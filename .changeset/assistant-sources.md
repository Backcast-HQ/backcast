---
"@backcast/ai": minor
"@backcast/web": minor
---

The assistant names sources and never blends them (ADR 0042, step 8), behind `BACKCAST_SOURCED_METRICS`. Its prompt tells it to name the source of every number, never to add sources together, and to state a team's blend as the team's blend, by its label, with its parts and their sources. The number check enforces it: a number made by adding sources is flagged however it's worded, and so is a blend's number in an answer that doesn't call it a blend with its parts' sources. The chat says why each number is marked.
