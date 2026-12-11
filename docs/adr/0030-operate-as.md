# 0030. Operate as: a host-started, time-limited session as a member

- Status: Proposed
- Extends: [0017](0017-plugin-host-services.md): adds a core service a plugin calls
  (`sessions`) and a host hook (`onOperateAs`), with their failure modes.
- Date: 2026-12-11

## Context

Someone helping a member (a hosted service's support team, or on a self-hosted install an admin
helping a colleague) often needs to see exactly what that member sees: their workspace, their
role, their brands, the numbers as they read them. Asking for screenshots is slow, and asking for
their password is wrong.

Sessions belong to the core (ADR 0007), so the core makes this one too; a plugin only asks for it.
It is a powerful credential: whoever holds it reads a workspace as one of its members. So the
design has to say how it starts, how long it lasts, what it can't do, and what record it leaves.

Better Auth's admin plugin has `impersonateUser`. It doesn't fit:

- it needs the staff member to be a signed-in Backcast user with an admin role, and a host's support
  staff are not members of a customer's workspace or users of the install;
- it swaps the admin's own browser session for one as the user, with no one-use link to hand over;
- impersonation sessions renew like any other (our sessions slide every day for two weeks), so a
  30-minute cap would need patching around it;
- it has no read-only mode, no list of things never allowed, and no reason or staff record.

## Decision

### Starting one

A plugin receives `sessions` in the core services passed to `start` (packages/plugin-api), beside
`reports`. Nothing in the core calls it: no page, route or job starts a session. With no plugin,
the feature doesn't exist on an install.

`sessions.operateAs({ workspaceId, userId, staff: { name, email }, reason, write = false,
ttlMinutes = 30 })`:

1. checks the input: `staff.name` and `reason` are non-empty (at most 200 and 500 characters),
   `staff.email` is an email address, `ttlMinutes` is a whole number from 1 to 30;
2. inside the workspace (RLS, as the app role), refuses a `userId` that isn't a member of
   `workspaceId`, and refuses a workspace that doesn't exist, with the same error;
3. records the session (below) with two fresh secrets: a link token, kept only as its SHA-256, and
   no session token yet;
4. calls the host hook `onOperateAs` with the start (below);
5. returns `{ sessionId, url, linkExpiresAt, expiresAt }`. `url` is
   `<workspace host>/operate-as/<link token>`: the workspace's own host with workspace subdomains,
   the install's base URL without. The link works for 2 minutes.

The session's clock starts here: `expiresAt` is the start plus `ttlMinutes`, whether or not the
link is opened at once. A link not opened within its 2 minutes ends the session.

`operateAs` is offered in the web app's process only, where the workspace's host is known. In the
worker it rejects with an error saying so; `endOperateAs` works in both.

### Opening the link

`GET /operate-as/<token>` on the workspace's host shows a page with one button, Start session.
It changes nothing, so a link previewer or a mail scanner that fetches the URL can't spend it.
The button posts to `/operate-as/<token>/start`, which:

1. refuses a request whose `Origin` isn't the workspace's host (CSRF);
2. with workspace subdomains, refuses unless the request's host is the session's workspace's host;
3. redeems the link in one statement, as `backcast_system`:
   `update ... set redeemed_at = now(), session_token_hash = $new where link_token_hash = $hash
and redeemed_at is null and ended_at is null and link_expires_at > now() returning ...`.
   Postgres locks the row for the update and re-checks `redeemed_at` for a second transaction
   waiting on it, so of two redemptions at once exactly one gets the row;
4. checks the member still belongs to the workspace;
5. sets the session cookie and redirects to the workspace's home.

Every refusal answers the same "This link has expired or was already used", saying nothing about
which.

The session cookie holds a second secret, made at redemption, never the link token: knowing the
link (from a browser history or a log) gives nothing once it's used. The cookie is
`__Host-backcast-operate-as` on https (Secure, `Path=/`, no `Domain`, so only the host that set it
receives it and no other subdomain can set or overwrite it), `HttpOnly`, `SameSite=Lax`, with
`Max-Age` the seconds left until `expiresAt`. On http (local development) it's
`backcast-operate-as`, without the `__Host-` prefix, which browsers only allow on Secure cookies.

### The session

- Recorded in `operate_as_sessions` (migration 0059): workspace, member, staff name and email,
  reason, mode (`write`), started, link expiry, redeemed, expires, ended, and why it ended
  (`ended`, `expired`, `link_unused`, `hook_failed`). Row level security with the workspace policy
  and `system_all` (ADR 0018). Only the SHA-256 of each secret is stored.
- On each request with the cookie, the core finds the session by the cookie's hash, as
  `backcast_system`, and uses it only if it was redeemed, hasn't ended and `expires_at > now()`,
  in the database's clock. Anything else is as if there were no cookie.
- It never renews. Nothing updates `expires_at`.
- It is not a Better Auth session. The member's own sessions, in `sessions`, are never read,
  changed or ended, and their password and accounts are never touched. Better Auth's own routes
  (`/api/auth/*`) keep answering for the browser's own sign-in, if any, never for the member.
- While it's valid, the signed-in user (`currentUser`) is the member, and their workspaces are
  only the session's workspace: every other workspace the member belongs to is a 404, as for a
  non-member.

### What it can do

Enforcement is server-side, in the paths every change already goes through, not by hiding
buttons:

- **Server actions** go through `workspaceAction` (lib/workspace-action.ts). In a session it is
  asked first, before the host's read-only check. Each action declares what it is with an option:
  `operateAs: "read"` for an action that only reads (the report history), `"write"` for a change
  that may run in a session started with `write: true`. With no declaration it is refused in every
  session. So a read-only session refuses every change, and a write session refuses everything not
  marked, failing closed for actions added later. `allowReadOnly` (leaving a read-only workspace)
  doesn't apply in a session.
- **Server actions outside a workspace** (making a workspace, opening the demo, accepting an
  invitation) refuse in a session. Signing out ends the session.
- **API routes** that change a workspace call `readOnly` (lib/workspace-access.ts), which refuses
  in every session. The assistant (`/api/assistant`) writes the member's conversation and spends
  the workspace's AI allowance, so it refuses in a read-only session.
- **The query API and MCP** (`/v1/query`, `/mcp`) accept only API keys, never a session cookie, so
  a session can't reach them, and it can't make a key.

**Never allowed, even with `write: true`.** None of these actions is marked `"write"`, and a test
fails if one is:

- members and roles: inviting, revoking an invitation, changing a role, removing a member, leaving;
- API keys: making and revoking;
- connection credentials: adding a login, connecting accounts or a sheet, workspace apps (platform
  app credentials), the AI provider and its key, and the connect routes (`/api/connect/*`);
- share links: making, copying and revoking;
- billing links: the host's own pages, which the host checks; the core has none;
- deleting anything: every action whose name says delete, remove, revoke or discard;
- the person's own account settings: their notification settings, and anything at `/api/auth`.

A refusal reads like a read-only workspace's, with the session's own message: "You're viewing as
<member> in read-only mode, so changes are off." or "That isn't allowed while viewing as <member>."

### The banner

Every signed-in page shows, above everything else and without a way to close it: "You're viewing
as <member name> (<staff name>). End session". End session is a form posting a server action that
takes no arguments: it ends the session the cookie names, clears the cookie and shows a page saying
the session ended. Next's server actions refuse a request from another origin, so another site
can't end it, and with no session id in the form one session can't end another.

### The host hook

`onOperateAs({ sessionId, workspaceId, userId, staff, reason, write, startedAt, expiresAt,
endedAt })` is an optional host service. It's called:

- **at start**, with `endedAt: null`, after the session is recorded and before the link is
  returned. If it throws, rejects or takes longer than 10 seconds, the session is ended
  (`hook_failed`) and `operateAs` rejects: a session never runs without the host having heard of it,
  and never without the core's record.
- **at end**, with `endedAt` set, once per session: when `endOperateAs`, End session or signing out
  ends it, and when it expires or its link goes unused, from a sweep in the worker each minute. The
  core marks the end as sent before calling, so it's called at most once; a failure is logged and
  not retried. The core's own record is already complete.

### Ending early

`sessions.endOperateAs(sessionId)` ends a session, whether its link was opened or not. It resolves
to `true` when it ended one and `false` when it had already ended or doesn't exist.

## Threat model

| Threat                                   | Defense                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stolen or leaked link                  | It works once and for 2 minutes. Opening it needs a POST from the workspace's host. Once used it's worthless: the cookie holds a different secret. The record says when it was redeemed.                                                                                                                                                        |
| Replay of a link                         | Redemption is one conditional `update`; a second, even at the same moment, finds `redeemed_at` set.                                                                                                                                                                                                                                             |
| Replay of the cookie                     | It's HttpOnly and host-only, sent only to the workspace's host over https, dies at `expiresAt` in the database's clock, and ends at once with End session or `endOperateAs`.                                                                                                                                                                    |
| Privilege escalation through write mode  | Write mode allows only actions marked `"write"`; members, keys, credentials, share links, deletes and account settings are never marked (tested). The session never makes a Better Auth session, an API key or an OAuth grant, so nothing outlives it. The member's role is the ceiling: RLS and the role checks run as they do for the member. |
| A staff identity forged without a plugin | No route, page or job starts a session; only `sessions.operateAs`, which only plugins receive. The staff name and email are the plugin's word, recorded as given: the host authenticates its staff.                                                                                                                                             |
| Reaching another workspace               | The session lists one workspace; the member's others are 404s. With subdomains the cookie is sent to that workspace's host only.                                                                                                                                                                                                                |
| Session fixation                         | The cookie's secret is made at redemption, never taken from the request. `__Host-` stops another subdomain setting it. Opening a new link replaces any session cookie the browser held, after ending that session.                                                                                                                              |
| CSRF on starting or ending               | Starting checks `Origin`; ending is a server action with Next's origin check and takes no session id. The cookie is `SameSite=Lax`.                                                                                                                                                                                                             |
| A host whose hook fails                  | At start, the session is ended and no link is returned. At end, the core's record is already written.                                                                                                                                                                                                                                           |
| Clock skew between web processes         | Every expiry is compared with the database's `now()`.                                                                                                                                                                                                                                                                                           |

## Audit trail

`operate_as_sessions` keeps every session for the life of the workspace: who (staff name and
email), as whom, why, which mode, when it started, when the link was used, when it ended and why.
Rows are never deleted by the app; deleting the workspace deletes them, and deleting the member's
account deletes theirs. Changes made in a write session are made as the member, like any change
they make, so the record of the session is what ties them to the staff member. The host hook lets
a host show owners an activity entry for each session.

## Consequences

- A host can offer "see what they see" support without passwords or shared accounts, and a
  self-hosted admin can do the same by writing a small plugin.
- Each server action now says whether a session may run it. A new action is refused in sessions
  until someone decides, which costs a line but can't open a hole by default.
- `currentUser` now reads one more cookie, with one indexed lookup by `backcast_system` when it's
  present.
- The worker runs one more sweep, only when a plugin sets `onOperateAs`.

## Open questions

- Should owners see the sessions in the workspace's settings? The table has what a page would
  need; this ADR leaves the page to the host hook for now.
