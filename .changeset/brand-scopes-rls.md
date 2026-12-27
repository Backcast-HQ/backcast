---
"@backcast/db": patch
"@backcast/web": patch
---

A membership or an invitation can give some of a workspace's brands instead of all of them (migration 0122). Row level security holds every table a brand owns, the warehouse included, to the member's brands, and shows none if their scope is ever missing. Nothing in the app sets one yet: everyone keeps every brand.

An API key, share link or invitation made at the moment its maker was removed from the workspace could survive the removal and keep working. Removing someone now waits for what they're making and revokes it too, and changes to a workspace's people take their locks in one order, so accepting an invitation can't make one fail.
