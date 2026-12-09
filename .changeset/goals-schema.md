---
"@backcast/db": minor
---

Tables for engagements, efforts, effort links, targets and target versions (ADR 0011), with row level security, plus `target_visibility` on API keys. An effort belongs to a client and may have no engagement; its links, its engagement and its targets must all be the same client's. An effort with links can only be archived. A target sits on exactly one engagement or effort and is internal unless made client-visible.
