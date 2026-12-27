# 0039. Deleting a workspace

- Status: Accepted (2026-12-13)
- Amends: [0017](0017-plugin-host-services.md): a host can delete a workspace through
  `deleteWorkspace`, a stable function like `lastActive`.
- Amended by: [0061](0061-audit-log.md): a host can turn on an audit log per workspace, which goes
  with the workspace; deleting an account blanks its name and address in every log.
- Date: 2026-12-13

## Context

Agencies lose clients all the time. When one leaves, nobody wants that client's data kept forever:
not the agency, not the client, and not a host that would otherwise pay to store it. Today the core
has no way to delete a workspace. ADR 0017 says that when one is added, it stays open to owners
even in a read-only workspace.

Deleting a workspace has to remove everything it owns, and only what it owns. What that is today:

- **Tenant tables.** Every table in `public` with a `workspace_id`: memberships, brands,
  connections and their sync state, logins, connection and login credentials, platform apps,
  engagements, efforts, effort links, targets and their versions, custom dimensions, purchase and
  lead actions, reports, report versions and templates, share links, API keys, invitations,
  connection alerts and their emails, query logs, the AI assistant's settings, conversations,
  messages and usage, operate-as sessions, Shopify redaction records, pseudonym erasures and brand
  logos. Logos are stored in Postgres (ADR 0029), so there are no files elsewhere. Most of these
  cascade from `workspaces`, directly or through `brands`, `connections` or `memberships`.
- **The warehouse.** Every `raw` and `wh` table carries `workspace_id` and `connection_id`, and a
  foreign key to its connection that cascades. Fact tables are partitioned by month, and each
  partition holds every workspace's rows for that month, so a workspace's rows are deleted, never
  dropped as partitions. `agg` has no tables yet. `wh.fx_rates` is shared and holds no tenant data.
- **Keys and credentials (ADR 0006).** Each workspace's data keys sit in `workspace_keys`, wrapped
  by the master key. The app role can't delete them; `backcast_system` can. Connector credentials,
  platform app secrets and the AI provider key are sealed with them. Fingerprints and the
  connectors' pseudonymizer (ADR 0034) are keyed from the earliest data key, so hashed customer IDs
  can't be linked once it's gone. Web and worker processes cache unwrapped keys in memory.
- **People.** Accounts (`users`, `accounts`, `sessions`) belong to people, not workspaces. A person
  can belong to several workspaces. Sign-in sessions name no workspace.
- **Queued jobs.** pg-boss payloads (ADR 0008) hold ids, dates and fixed values only, never client
  data, but sync, backfill, purge and alert jobs name the workspace.
- **Audit records.** There is no separate audit log. Operate-as sessions (ADR 0030) and query logs
  are the workspace's records and live in its tables. Worker logs carry ids, never client data.

The core already deletes data three ways, and this reuses them: the **connection purge** (issue
#25) deletes a removed connection's `raw` and `wh` rows a table and a month at a time, each in its
own short transaction, then the connection; a sweep resends it until it's done. **Shop redact**
erases a store's logins and data after Shopify asks. **Retention** (ADR 0025) drops whole months for
every workspace at once, which doesn't help here.

## Decision

### Who can delete, and how they confirm

- Only an owner can delete a workspace, from a **Danger zone** at the foot of workspace settings,
  which only owners see. Admins and members don't see it, and the server action refuses them.
  A session as a member (ADR 0030) is always refused, write or not.
- The dialog says what goes: every brand, connection, report, target and all synced data, the
  stored credentials, and the accounts of people who belong to no other workspace. It names how
  many brands and members there are.
- The owner types the workspace's **slug** to confirm. The slug is unique and shown in the address
  bar; names can repeat and can be hard to type.
- The owner must have **signed in within the last 15 minutes**. If they haven't, the dialog asks
  them to sign in again and brings them back to settings. This works the same for password, Google
  and Microsoft sign-in, where asking for a password would not.
- The action works in a read-only workspace (ADR 0017), so a host that locks a workspace for
  billing can't stop its owners from deleting it.

### A seven-day recovery window

Deleting schedules the purge for **seven days later**. Until then the workspace is **locked**, and
any owner can cancel.

Seven days, because a wrong click, an owner acting alone, or a takeover of one owner's account
should be catchable by another owner who sees the email, across a weekend and a short absence; and
because a departing client's data should be gone within days, not months. Longer helps nobody who
meant it; shorter misses the person on holiday. The window isn't a setting: one known answer is
easier to explain and to test. A host that needs a different one passes its own (below).

While the workspace is locked:

- Every page of the workspace shows only a notice: when it will be deleted, and by whom it was
  asked. Owners see **Cancel deletion**. Other members can still leave.
- Syncs, backfills and discovery stop: the dispatcher skips it and a sync that starts finds it
  locked and does nothing. A sync already running finishes; the purge deletes what it wrote.
- API keys, the MCP server and share links refuse it as if it didn't exist.
- No new session as a member starts, and any running one is ended when deletion is scheduled, so
  the host hears it end (ADR 0030).
- Nothing is deleted yet, so canceling brings everything back as it was. Syncs catch up on their
  next run.

Owners get an **email when deletion is scheduled** (with the date, who asked, and a link to cancel)
and **when it's done**. The worker sends both: the first from a sweep that finds scheduled
deletions not yet announced, so the owner action and a host's call send the same email.

### The host call

A host deletes a workspace with `deleteWorkspace(tx, workspaceId, options?)`, exported from
`@backcast/db` and documented for plugin authors like `lastActive`: a stable function a host calls
as `backcast_system`, with no signed-in session. It's for a host's own processes (a closed account,
a lapsed trial), never wired to a customer's request: a customer deletes through the owner flow
above, with its confirmation.

- By default it schedules the same seven-day window, locks the workspace and announces it, exactly
  as an owner's request does.
- `{ after: Date }` sets another time, and `{ immediately: true }` purges as soon as the worker
  next looks. Immediate deletion shreds the workspace's keys inside the host's transaction, so the
  credentials are unreadable the moment it commits.
- It's idempotent: calling it on a workspace already scheduled moves the time only earlier, and on
  one already gone it returns `"gone"`.
- A matching `cancelWorkspaceDeletion(tx, workspaceId)` cancels within the window.
- `CoreServices` gains nothing: the call needs no plugin identity, and a host already reaches the
  database as `backcast_system` for `lastActive`.

### The purge

A worker job, `workspace.purge`, run as `backcast_system`, plus a sweep every five minutes that
sends it for every workspace whose time has come (and resends it for any purge left unfinished).
Each step is its own short transaction and only deletes, so the job can stop anywhere and start
again from the top.

1. **Shred.** As `backcast_system`, in one transaction with the workspace row locked (so a cancel
   can't slip in): write the tombstone (below) and delete the workspace's rows from
   `workspace_keys`. From this commit, no stored credential can be opened, even from a copy of a
   row the later steps haven't reached. Then, as the app role inside the workspace: delete every
   sealed value (`login_credentials`, platform apps, the AI provider settings) and mark every
   connection removed, so no sync writes to it again. (The app role can't delete data keys, and
   the system role holds no grants on the credential tables, so this is two transactions, keys
   first.)
2. **Warehouse.** For each connection, run the connection purge's steps: its `raw` and `wh` rows a
   table and a month at a time, then the connection. This keeps each transaction to one partition
   and keeps locks short, as the connection purge already does.
3. **The rest.** Owners' addresses are read for the email, then `delete from workspaces` removes
   everything that cascades from it: memberships, brands, engagements, efforts, targets, reports,
   share links, API keys, invitations, query logs, AI conversations and usage, operate-as records,
   logos and anything a running sync added after step 2.
4. **People.** Accounts of people who were members of this workspace and now belong to none are
   deleted, with their sign-in sessions and linked sign-in accounts. Someone who belongs to another
   workspace keeps their account.
5. **Jobs.** Queued and finished pg-boss jobs whose payload names the workspace are deleted.
6. **Done.** The tombstone records when the purge finished, and owners get the email. A failed
   email is logged and not resent: the data is already gone.

A purge that fails part way is retried by pg-boss and resent by the sweep; each step deletes only
what is still there. The sweep logs at error level any purge over a day past its time.

Web and worker processes may still hold an unwrapped data key in memory after step 1, until it's
evicted or the process restarts. Nothing is left for it to open: the sealed values go in the same
transaction.

### What is kept

A **tombstone** in `workspace_deletions`: the workspace's id, when deletion was asked, when the
purge started and finished, and whether an owner or a host asked. No name, no slug, no people, no
client data. It lets a host's repeated call answer `"gone"` instead of "not found", and lets an
operator see that a workspace was deleted on purpose. Only `backcast_system` reads it.

The slug is free again once the purge is done.

Backups are outside the core: the compose stack's `backup` service keeps a deleted workspace's rows
until its backups rotate out, as with retention (ADR 0025). A restored backup brings back the
wrapped keys with the rows; the self-host docs say so.

### Schema (migration 0075)

- `workspaces` gains `deletion_requested_at`, `deletion_origin`, `deletion_requested_by` (a user,
  set null when they go), `delete_after`, `deletion_announced_at` and `deletion_started_at`. The
  purge sets the last under the row lock when it shreds the keys; from then on no cancel wins. Requested and after are both set or both null.
  The app role can set and clear them through the owner action, as it updates workspaces today.
- `workspace_deletions` (the tombstone): `workspace_id` primary key with no foreign key, `origin`
  (`owner` or `host`), `requested_at`, `started_at`, `purged_at`. RLS on, a `system_all` policy
  (ADR 0018) and no grant to the app role.

## Consequences

- An owner can delete a workspace and know it's gone within about a week, with a week to undo a
  mistake. A host can do the same without a session, at once if it needs to.
- Credentials are unrecoverable from the moment the purge starts, not when it ends.
- The deletion reuses the connection purge, so a new warehouse table that the connection purge
  covers is covered here too; its test already fails when a table is missed.
- Every path into a workspace (pages, server actions, the API, MCP, share links, the dispatcher,
  sync jobs) must check the lock. Tests cover each.
- People who only belonged to the deleted workspace lose their accounts, the owner who deleted it
  included. The dialog says so first.
- Deleting is not instant for owners, so a workspace that must go today needs a host or an
  operator to call `deleteWorkspace` with `immediately`.

## Amended at build: email from plugins

Added in response to the cloud's CR-22. A host emails people for more than support resends (a
trial ending, a change support made), and running a second mail provider beside the core's would
mean two sets of settings and limits. So plugins get `core.mail.send`, in the web app and the
worker, which sends one notice through `sendEmail` in the core's layout (`noticeEmail`: plain-text
paragraphs and one optional button, all escaped) to a workspace's owners, its members or one
member. The plugin names who it's for, never an address, and each person gets their own copy.

- **Limits** are counted in recipients over the last hour, per plugin and kind, in the workspace
  (100) and on the install (1,000, `BACKCAST_PLUGIN_EMAILS_PER_HOUR`), under an advisory lock per
  plugin and kind so concurrent sends can't both slip under. Recipients a send failed for don't
  count.
- **The record** is `plugin_emails` (migration 0103), reached by backcast_system only: plugin,
  kind, workspace, audience, recipient user ids, those it failed for, the outcome and the time.
  No addresses and no message, so it holds nothing a person typed, and it goes with its
  workspace. `mail.sent` lists a plugin's own.
- **Outcomes** follow the support actions' (`sent`, `failed`, `limited`, `off`, `not_needed`),
  but `send` rejects a malformed request rather than answering `failed`, since that's a bug in
  the plugin, not something to retry.

## Answered questions

- Does a person who belonged only to the deleted workspace keep their account (empty, able to
  make or join another), or lose it? They lose it: an account with no workspace holds nothing but
  personal data, so the purge deletes it.
- Should the window depend on the host? No: it stays seven days in the core. A host that wants
  another window sets its own time with `deleteWorkspace`'s `after` or `immediately`, so this needs
  no core change.

### Amended at build: email outside a workspace

- Date: 2026-12-27

`core.mail` also sends to addresses outside a workspace ([ADR 0059](0059-published-reports-for-plugins.md),
migration 0121). `plugin_emails` keeps those recipients as keyed hashes, never addresses, and
`outside_recipients` holds who has unsubscribed. Both go with their workspace, whose deleted keys
make the hashes mean nothing in a backup. A workspace scheduled for deletion sends none; its
members can still be told.
