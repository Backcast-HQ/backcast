---
"@backcast/db": minor
"@backcast/web": minor
---

A first-login walkthrough: the first time someone opens a workspace, a short dialog walks through how Backcast works (brands, connections, the Overview, engagements and targets, reports, the assistant, and Settings for owners and admins). Skip, Close or Escape closes it at any step, it doesn't open by itself again, and **How Backcast works** in the menu opens it again. Whether a person has seen it is kept on their account (`users.walkthrough_seen_at`, migration 0055); everyone with an account before this release counts as having seen it. `walkthroughSeen` and `markWalkthroughSeen` read and write it under the person's own row.
