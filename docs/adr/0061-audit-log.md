# 0061. An audit log a host turns on

- Status: Accepted (2026-12-27)
- Amends: [0039](0039-workspace-deletion.md), which says there's no separate audit log: there is
  one now, for the workspaces a host asks for it. It goes with the workspace, like the rest.
  [0007](0007-auth.md), which says IP addresses aren't recorded: sessions still hold none, but this
  log's sign-in events do, only while the log is on.
- Extends: [0017](0017-plugin-host-services.md) with a host hook (`auditLog`) and a core service
  (`audit`); [0030](0030-operate-as.md), whose sessions appear in the log.
- Date: 2026-12-27

## Context

An agency's owners want to answer "who did that?": who invited this person, who removed that
connection, who made the key, where someone signed in from. Today the core keeps pieces: a report's
versions name who saved them, an operate-as session has its own row, and most other changes leave
nothing once the row they changed is gone.

A log like that is only worth having if it can be believed. It has to be written with the change, so
one never exists without the other; it has to be out of reach of the app that writes it; and it has
to say who, including when "who" was a host's staff viewing as a member. It also holds personal data
(names, addresses, IPs) that the core has so far kept to a minimum, so it shouldn't exist where
nobody asked for it.

## Decision

### Off unless a host turns it on

`HostServices.auditLog(workspace)` says whether a workspace keeps a log. With no plugin, or an answer
of no, nothing is written and nothing extra is read. There's no setting or environment switch.

The hook is asked **before** the change's transaction, never inside one, so a slow host never holds
row locks. Its answer is kept for a minute per workspace in each process, calls for one workspace at
once share one ask, and an ask is given up on after two seconds (`AUDIT_LOG_TIMEOUT_MS`).

**When the hook fails** (it throws, takes too long, or answers something that isn't true or false),
the change goes ahead, and the event is decided by the last answer this process had for the
workspace, or written if it had none. The choice is between keeping an event nobody may have asked
for and losing one somebody relies on. A missing event can't be got back, and an outage is exactly
when someone might want one hidden. An extra one stays inside its own workspace, unseen (only a host
can show the log), until the host's `prune` or the workspace's deletion. The failure is logged, and
the stand-in answer is kept for the same minute, so an outage costs one wait a minute and not one per
request.

### Written with the change

`recordAudit(tx, action, target, ...)` writes a row in the transaction that makes the change. If the
change fails, the row goes with it; if the row can't be written, neither is the change. It's called
inside the `@backcast/db` function that makes the change (`removeMember`, `createApiKey`,
`publishReport`), not in the pages that call it, so every caller of the function is covered.

Who is acting, and whether the log is on, is fixed when the transaction is opened:
`withWorkspace(id, fn, { audit })`, which the web app's `inWorkspace` passes for every page and
action. A transaction opened without it records nothing: the demo loader, a sync's writes. Tests
read the source to keep this honest: every server action is listed with the events it writes, or why
it writes none, and so is every direct `withWorkspace` in the web app and the worker.

### What an event says

Workspace, time, actor, action, target and summary, and for sign-ins and session starts the client's
IP and user agent.

- **Actions** are `<thing>.<verb>`, from the list the core exports as `AUDIT_ACTIONS`. A name is
  never reused for something else.
- **Summaries** are the core's own sentences, picked from a fixed table by action and variant.
  `recordAudit` takes no free text, so a name, a token or an email's content can't end up in one.
  Names of things (a brand, a report, a key's name) go in `target.label`, as data, cut to 200
  characters.
- **Actors** are a person, a host's staff member viewing as a person, an API key, or the system (the
  worker, a plugin, a request from Shopify). `api_key` is in the shape and the table, but no API key
  can make a listed change today.
- **IP** only when a trusted proxy gives one (`BACKCAST_TRUSTED_PROXY_HOPS`) and it reads as an
  address. **User agent** has control characters removed and is cut to 512 characters. `recordAudit`
  takes neither, so no other event can hold them.

### Append-only

`backcast_app` may select and insert, under forced RLS, and never update or delete; it can't set an
event's id or time either. `backcast_system` deletes for `prune`, and may blank the personal columns
below, and change nothing else. Deleting a workspace deletes its log by cascade.

### People who leave

An event keeps the actor's name and address as they were, so it still reads after they're removed
from the workspace. When their **account** is deleted (ADR 0039), a trigger on `users` blanks what
identifies them in every workspace's log, in the same transaction: name, address, IP and user agent
where they were the actor, and their name, address, IP and user agent where they were the target,
invitations to their address included. The event stays, with their random user id, which then leads
nowhere.

### Sign-ins

A sign-in names an account, not a workspace. It goes in the log of **every workspace the account is
a member of** whose log is on, read when it happens. So do signing out and a failed sign-in.

- A failed sign-in for an address with no account is recorded nowhere. One for an address with an
  account shows only in workspaces the account is already a member of, whose people know it exists.
  It's looked up and written after the response, so it takes no longer than one for an unknown
  address.
- A failed sign-in's actor is a person with no id, name or address: whoever tried hasn't shown who
  they are. The member is the target. What was typed is never recorded, address or password.
- The sign-in limits cap guesses per address and client, which someone with many clients can get
  around, so the log keeps at most 20 failed sign-ins per member an hour in a workspace; the last
  says that later ones aren't listed.
- A sign-in is written just after the session is, not in its transaction, which is Better Auth's. A
  failure to write one is logged and never stops the sign-in.

### Sessions as a member

Starting one is recorded in the transaction that starts it, with the staff member as the actor.
Opening its link (with IP and user agent) and its end are recorded in the transaction that changes
the session, by copying the start's event: a session whose start is in the log has its end there
too, wherever it's ended from, with nothing to ask a host. A change made in a session names the
staff member and the person they were viewing as.

### Reading and pruning

`listAuditEvents(tx, filter)` reads one workspace's log under RLS, newest first, by time, person and
action (`member.*` for every action of a thing). Its cursor is the last row's exact time, to the
microsecond, and its id, so rows at the same instant are never skipped or repeated. A plugin gets
the same read as `core.audit.list`, and `core.audit.prune(workspaceId, before)`, which the core never
calls itself: how long to keep a log is the host's promise to make.

## Consequences

- With no host, nothing changes: no rows, no queries, no waits.
- A function that changes something worth logging has to say so. The tests catch a new server action
  that isn't listed.
- An event outlives what it describes, so its target's id may lead nowhere.
- A host that turns the log on must prune it; the core doesn't.
- Opening and ending a session that started just before a host turned the log off are still recorded,
  for up to 30 minutes.

## Amended at build

- No actor columns were added. Who published a version is already in `report_versions.saved_by`, and
  a removed connection's row is deleted by its purge, so a column there would last minutes. The
  event names both.
- `brand.archived` is in `AUDIT_ACTIONS`, but nothing in the core archives a brand yet.
- `member.scope_changed` is written when someone's brands change (ADR 0060), beside
  `member.role_changed` when their role does. What the change revokes is logged as when someone is
  removed, saying that the person now sees less. An invitation to some brands, or as a client, has a
  sentence of its own.
- Under ADR 0060, only someone with every brand reads the log inside the app's own transactions: it
  names other brands and people. Anyone writes to it: the policies are on reading alone, so a client
  who leaves is logged. A client's other transactions are read-only and change nothing to log.
  Sign-ins are written as the workspace, not as the member, since the log is the workspace's.
- Making a workspace isn't recorded: the host can't be asked about a workspace that doesn't exist
  yet. A deletion is recorded when an owner schedules or cancels it, not when a host does.
