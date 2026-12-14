---
"@backcast/web": patch
"@backcast/db": patch
---

The account picker is clearer about what it will do. An account the brand already has is marked **Connected**, and one this login already serves can't be ticked or counted again. **Connect accounts** stays off, with the reason beside it, until an account is ticked. When only some accounts connect, the page links to the Connections page, where the ones that did are marked **New**, and keeps the failed ones on screen with their reasons.
