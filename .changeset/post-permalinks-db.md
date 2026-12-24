---
"@backcast/db": minor
---

`wh.social_posts` gains `permalink` (ADR 0054, migration 0117): the address a platform itself gives
for a post, nullable, checked to be `https://` and at most 2,048 characters. The Posts tab's post
listing returns it.

Upgrade: run migrations. Posts already stored have no permalink until their next sync lists them.
