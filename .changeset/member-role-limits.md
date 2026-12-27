---
"@backcast/web": patch
"@backcast/db": patch
"@backcast/docs": patch
---

Only owners and admins publish reports, delete a report someone else made or one that's been published, save templates, and make or revoke share links. Members still make and edit report drafts and delete their own unpublished ones; the role is checked in the same transaction as each change, and the builder and report page hide what a member can't do and say who can. The Member role's description now says what members can do.
