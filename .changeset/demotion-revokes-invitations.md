---
"@backcast/db": patch
"@backcast/docs": patch
---

Making an owner or admin a member now revokes the invitations they sent that haven't been accepted. Until now those stayed open, so an admin who had invited a second address of their own as an admin could use it to become one again.

Security: an admin made a member could return as an admin through an invitation they had sent earlier. If you've changed someone's role to member, check **Waiting to join** on **Members** and revoke any invitation you don't recognize.
