---
"@backcast/db": patch
"@backcast/web": patch
"@backcast/docs": patch
---

Removing a member, or leaving a workspace, now revokes everything that person made there that works without their sign-in: their API keys (the MCP key too), their share links, and the invitations they sent that haven't been accepted. Before, those kept working after the person was gone. The revocation happens in the same transaction as the removal and keeps the rows as **Revoked**; the remove and leave confirmations say what will stop working, for example "2 API keys and 3 share links they made will stop working." The Members, API keys, MCP and share links docs say so, and ADRs 0020, 0021 and 0037 record it.

Upgrade: keys and links made by people who left before this release are not revoked by it; review **Settings > API keys** and each report's **Share links** for ones you no longer want.
