---
"@backcast/db": patch
"@backcast/web": minor
---

Until 2027-04-01, Connections and Health ask an owner or admin to reconnect a Shopify store whose sign-in still holds a non-expiring token that the next sync can't swap by itself: its app was removed, the connection is paused, or Shopify refused the swap. Signing in again keeps the connection and its history. A pasted token is left as it is.

Upgrade: nothing to do. Stores whose app is still on the Apps page move to expiring tokens on their next sync; reconnect any store the note names before 1 April 2027.
