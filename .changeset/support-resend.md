---
"@backcast/plugin-api": minor
"@backcast/web": minor
"@backcast/auth": patch
"@backcast/db": patch
"@backcast/worker": patch
---

A plugin can resend a verification email or an invitation for a host's support staff, through `core.support` in its `start`: `resendVerification(userId)` and `resendInvitation(workspaceId, invitationId)`. Each sends the same email the app sends, within the same hourly limits, and nothing a customer sends can reach them. An invitation sent again is replaced by a new one, whose link works for seven days; its id comes back as `invitationId`.
