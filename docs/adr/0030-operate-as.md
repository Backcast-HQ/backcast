# 0030. Operate as: a host-started, time-limited session as a member

- Status: Accepted (2026-12-11)
- Extends: [0017](0017-plugin-host-services.md): adds a core service a plugin calls
  (`sessions`) and a host hook (`onOperateAs`), with their failure modes.
- Extended by: [0061](0061-audit-log.md): where a host keeps an audit log, a session's start, opening
  and end are in it, and so is what it changes, under the staff member's address.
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
   `staff.email` is an email address, `ttlMinutes` is a whole number from 1 to 30; and checks the
   link's address can be built and is https (plain http only on localhost), so a session's cookie
   never travels unencrypted. A refusal here records nothing and calls no hook;
2. inside the workspace (RLS, as the app role), refuses a `userId` that isn't a member of
   `workspaceId`, and refuses a workspace that doesn't exist, with the same error;
3. records the session (below) with two fresh secrets: a link token, kept only as its SHA-256, and
   no session token yet;
4. calls the host hook `onOperateAs` with the start (below);
5. returns `{ sessionId, url, linkExpiresAt, expiresAt }`. `url` is
   `<workspace host>/operate-as/<link token>`: the workspace's own host with workspace subdomains,
   the install's base URL without. The link works for 2 minutes, or until the session's own expiry
   when that's sooner.

The session's clock starts here: `expiresAt` is the start plus `ttlMinutes`, whether or not the
link is opened at once. A link not opened within its 2 minutes ends the session.

`operateAs` and `endOperateAs` work in every process that offers `sessions`, the web app and the
worker alike. The link's host comes from the environment alone (`BACKCAST_BASE_URL` and, with
workspace subdomains, `BACKCAST_WORKSPACE_DOMAIN`, from `@backcast/core/hosts`) and the workspace's
slug, which the start reads from the database; nothing about it depends on a request. Both run
the one sequence above (`beginOperateAs` in `packages/db`), so every check holds in each process:
https except on localhost, the member check, the hook before the link is returned, and the TTL.
With a hook set, the worker also needs `DATABASE_SYSTEM_URL`, to end a session whose hook failed,
and refuses before recording anything without it. (Until 2026-12-13 the worker refused `operateAs`,
on the belief that only the web app knew the workspace's host.)

### Opening the link

`GET /operate-as/<token>` on the workspace's host shows a page with one button, Start session.
It changes nothing, so a link previewer or a mail scanner that fetches the URL can't spend it.
Its referrer policy is `same-origin`: the token in its address is never sent to another site, and
its form's post still carries the page's `Origin` (under `no-referrer` browsers send
`Origin: null`). The button posts to `/operate-as/<token>/start`, which:

1. refuses a request whose `Origin` isn't the workspace's host, or whose `Sec-Fetch-Site` is
   present and not `same-origin` (CSRF);
2. with workspace subdomains, refuses unless the request's host is the session's workspace's host;
3. redeems the link in one statement, as `backcast_system`:
   `update ... set redeemed_at = now(), session_token_hash = $new where link_token_hash = $hash
and redeemed_at is null and ended_at is null and link_expires_at > now() returning ...`.
   Postgres locks the row for the update and re-checks `redeemed_at` for a second transaction
   waiting on it, so of two redemptions at once exactly one gets the row. The same statement checks
   the member still belongs to the workspace, and records the client's address (as far as
   `BACKCAST_TRUSTED_PROXY_HOPS` lets the core trust `X-Forwarded-For`) and user agent;
4. only once it's opened, ends any session whose cookie the browser already held (one browser, one
   session), so a spent or bad link never ends a running one;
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
  reason, mode (`write`), started, link expiry, redeemed and from where (address and user agent),
  expires, ended, and why it ended (`ended`, `expired`, `link_unused`, `hook_failed`). Row level
  security with the workspace policy and `system_all` (ADR 0018). Only the SHA-256 of each secret
  is stored. The app role may only insert and read; `backcast_system` may read, and update only
  the columns that opening and ending set, never who, as whom, why, the mode or the expiry.
- On each request with the cookie, the core finds the session by the cookie's hash, as
  `backcast_system`, and uses it only if it was redeemed, hasn't ended and `expires_at > now()`,
  in the database's clock. A cookie that names no such session never falls back to the browser's
  own sign-in, which would leave staff acting as themselves while they think they're the member:
  the request is sent to `/operate-as/clear`, which records the end (as `expired`, at the expiry,
  for one that ran out), clears the cookie and says the session ended. That route leaves a running
  session alone, so a link to it can't end one.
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
  doesn't apply in a session. A test holds the exact lists of actions marked `"read"` and
  `"write"`, so marking one is a reviewed decision. The writes are a brand's own setup and
  reporting: its settings, targets, engagements, efforts, fields, conversions, connections'
  switches and syncs, and reports and templates.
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
- share links and sharing: making, copying and revoking links, and sharing a target or field with
  those the team reports to;
- billing: adding a brand (a host may charge per brand), and a backfill (it spends the platforms'
  API allowance). The host's own pages are the host's to guard: in a session the core hides the
  host's `workspaceLinks` and the link on a read-only notice, and `sessions.current()` tells the
  host's own pages and routes that a request is a session's;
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
  and never without the core's record. The sweep still tells the host of that end, since a hook
  that timed out may have accepted the start after the wait gave up.
- **at end**, with `endedAt` set, once per session: when `endOperateAs`, End session or signing out
  ends it, and when it expires or its link goes unused, from a sweep in the worker each minute. The
  core marks the end as sent before calling, so it's called at most once; a failure is logged and
  not retried. The core's own record is already complete.

### Ending early

`sessions.endOperateAs(sessionId)` ends a session, whether its link was opened or not. It resolves
to `true` when it ended one and `false` when it had already ended or doesn't exist. Any end of a
session already past its expiry but not yet swept is recorded as `expired`, at the expiry.

### Telling a request is a session's

`sessions.current()` gives the session the web request runs in, or `null`; in the web app,
`isOperateAs()` (lib/operate-as.ts) does the same for core code. Anything that records the member's
own activity skips a session's requests, since they aren't the member's.

## Threat model

| Threat                                   | Defense                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A stolen or leaked link                  | It works once and for 2 minutes. Opening it needs a POST from the workspace's host. Once used it's worthless: the cookie holds a different secret. The record says when it was redeemed.                                                                                                                                                        |
| Replay of a link                         | Redemption is one conditional `update`; a second, even at the same moment, finds `redeemed_at` set.                                                                                                                                                                                                                                             |
| Replay of the cookie                     | It's HttpOnly and host-only, sent only to the workspace's host over https, dies at `expiresAt` in the database's clock, and ends at once with End session or `endOperateAs`.                                                                                                                                                                    |
| Privilege escalation through write mode  | Write mode allows only actions marked `"write"`; members, keys, credentials, share links, deletes and account settings are never marked (tested). The session never makes a Better Auth session, an API key or an OAuth grant, so nothing outlives it. The member's role is the ceiling: RLS and the role checks run as they do for the member. |
| A staff identity forged without a plugin | No route, page or job starts a session; only `sessions.operateAs`, which only plugins receive. The staff name and email are the plugin's word, recorded as given: the host authenticates its staff.                                                                                                                                             |
| Reaching another workspace               | The session lists one workspace; the member's others are 404s. With subdomains the cookie is sent to that workspace's host only.                                                                                                                                                                                                                |
| Session fixation                         | The cookie's secret is made at redemption, never taken from the request. `__Host-` stops another subdomain setting it. Opening a new link replaces any session cookie the browser held, ending that session only once the new one has opened.                                                                                                   |
| CSRF on starting or ending               | Starting checks `Origin`; ending is a server action with Next's origin check and takes no session id. The cookie is `SameSite=Lax`.                                                                                                                                                                                                             |
| A host whose hook fails                  | At start, the session is ended and no link is returned. At end, the core's record is already written.                                                                                                                                                                                                                                           |
| Clock skew between web processes         | Every expiry is compared with the database's `now()`.                                                                                                                                                                                                                                                                                           |
| The link token in logs                   | The core's log scrubbing removes `/operate-as/<token>` from paths. The link page is never cached or indexed and sends no referrer to other sites.                                                                                                                                                                                               |
| A cookie sent over plain http            | `operateAs` refuses an install served over http, except on localhost.                                                                                                                                                                                                                                                                           |
| Reaching the host's billing              | The host's links are hidden in a session, and `sessions.current()` lets the host's own pages refuse one. With workspace subdomains the cookie never reaches the shared host, where those pages would run as the browser's own sign-in, never the member.                                                                                        |
| Staff left acting as themselves          | A session's cookie that's over sends the request to clear it, never falling back to the browser's own sign-in.                                                                                                                                                                                                                                  |

## Audit trail

`operate_as_sessions` keeps every session for the life of the workspace: who (staff name and
email), as whom, why, which mode, when it started, when and from where (address and user agent) the link was used, when it ended and why.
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
- The worker runs one more sweep each minute, on every install with a system database, so the
  record says when every session ended whether or not a host hook is set.

## Amended at build: a host's check on sessions that can make changes

Added in response to the cloud's CR-23. A host that lets owners turn changes by support on and off
checked that before calling `operateAs`, so an owner turning changes off between that check and the
session's start could still let one start. The `allowOperateAsWrite` host service closes the gap:
`beginOperateAs` asks it for a session that can make changes after recording the session and
before telling `onOperateAs`. When the host withdraws its permission it ends every running session
that can make changes, and a session its check allowed is already one of them. Anything but `true`
ends the session with `hook_failed`, the same end reason as a failed `onOperateAs`, so the table
needs no new value. Read-only sessions never ask.

## Open questions

- Should owners see the sessions in the workspace's settings? The table has what a page would
  need; this ADR leaves the page to the host hook for now.
- Changes made in a write session are recorded as the member's, like any change they make; the
  session's record and its times are what tie them to the staff member. Stamping each change with
  the session would need a column on every table that records who changed it, so it's left for
  when a page shows a change history.
