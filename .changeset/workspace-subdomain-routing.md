---
"@backcast/web": minor
"@backcast/docs": minor
---

An optional mode serves each workspace on its own subdomain. Set `BACKCAST_WORKSPACE_DOMAIN` (with `BACKCAST_BASE_URL` directly under it), and `acme.<domain>` serves the workspace `acme` at `/`, while the shared host keeps sign-in, invitations, the workspace list, the APIs, OAuth callbacks and webhooks. `/w/<slug>` addresses move to the workspace's host. Without the setting nothing changes.
