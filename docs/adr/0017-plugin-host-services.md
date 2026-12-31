# 0017. Plugin host services

- Status: Accepted
- Extends: [0003](0003-repositories.md): records the host services in `packages/plugin-api`, how
  each one fails, and how they may change.
- Amended by: [0024](0024-ai-assistant.md): a read-only workspace still saves a person's own
  assistant conversations and usage rows, and lets them delete their conversations.
- Amended by: [0060](0060-brand-scopes-and-clients.md): adds `memberScopes`, which fails closed and
  decides only what can be newly given; `workspaceLinks` isn't asked for a client.
- Date: 2026-12-09

## Context

ADR 0003 lets a hosted deployment reach the core only through `packages/plugin-api`, and the core
must run with no plugins. The first extension points are host services: functions a plugin
supplies in place of one of the core's defaults (the master keyring, who may sign up, which
workspace addresses may be taken). A hosted deployment builds on a tagged release and depends on
each service's signature and on what the core does when the service fails. Nothing written down
says which of those a release may change, so a change that looks harmless in the core (a renamed
field, a throw caught where it used to propagate) could break a deployment or let it overcharge,
lock out or expose its users.

## Decision

**One plugin per service.** A plugin is a plain object with a unique `name` and optional
`services`. `resolveHostServices` reads the list from `@backcast/plugins` and refuses to resolve
when two plugins set the same service or share a name, with a `PluginConflictError` naming both.
The web app (from `instrumentation.ts`) and the worker call it at startup and exit when it throws,
so a conflict stops the install from starting rather than picking one plugin silently.

**Every service is optional.** The core ships an empty plugin list. With no plugins, a
self-hosted install behaves exactly as it did before host services existed: the keyring comes from
`BACKCAST_MASTER_KEY`, sign-up is the first person then invited addresses, and nothing extra is
checked, locked, counted or shown.

**How each one fails.** A service's failure mode is part of its contract.

| Service                         | Asked                                                                    | If it throws or fails                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `masterKeyring`                 | Worker: at startup. Web: when the vault is first needed.                 | Throws or takes over 30 s: the worker exits; the web app retries on next use.                          |
| `auth.allowSignUp`              | On a password sign-up, under the lock that serializes sign-ups.          | Fails closed: no account is made.                                                                      |
| `auth.allowSocialSignUp`        | On a Google or Microsoft sign-up.                                        | Fails closed: no account is made.                                                                      |
| `slugPolicy`                    | When someone makes a workspace (not the demo), after core checks.        | Fails closed: the slug is refused.                                                                     |
| `brandAllowance` (1)            | When a brand is added, in its transaction, under a lock.                 | Fails closed: the brand isn't added.                                                                   |
| `workspaceAccess` (1)           | Once per request for the workspace being viewed.                         | Fails open: the workspace stays fully usable, and the error is logged.                                 |
| `workspaceLinks` (1)            | On each page of the workspace.                                           | No host links show, and the error is logged.                                                           |
| `feedback` (5)                  | When someone chooses Send feedback, not on each page.                    | The tab says it can't be sent right now, and the error is logged.                                      |
| `auditLog` (2)                  | Before a change's transaction, once a minute per workspace.              | The last answer stands in, or yes with none; the change always goes ahead ([0061](0061-audit-log.md)). |
| `syncConcurrency` (3)           | Worker: per workspace on each dispatch. Web: when someone starts a sync. | Two syncs at once, the default, and the error is logged ([0008](0008-jobs.md)).                        |
| `GET /api/auth/get-session` (1) | By a host's own pages on the shared host.                                | Not a service: a core endpoint that stays enabled (below).                                             |
| `GET /api/signed-in` (4)        | By a host's own pages on the shared host.                                | Not a service. A failure is a 5xx, never "signed out": the host lets nobody in.                        |

- `masterKeyring` must settle within `KEYRING_TIMEOUT_MS` (30 seconds), or the attempt fails and
  a keyring that arrives later is dropped without being closed: the host bounds its own startup,
  or closes what a late attempt opened. The worker logs, reports and exits. The web app keeps
  serving: what needs the vault (saving or reading connector credentials) fails, and the next use
  tries the keyring again. With the service set, `BACKCAST_MASTER_KEY` isn't read.
- Password sign-ups wait on one lock while `allowSignUp` is asked. With a custom `allowSignUp` and
  no `allowSocialSignUp`, Google and Microsoft sign-up make no accounts.
- `slugPolicy` and `brandAllowance` fail the request when they throw, so a host that can't decide
  never lets one through. A second brand added to the same workspace waits for the first answer.
- `workspaceAccess` fails open so that a host's outage never locks people out. Its `read_only`
  answer keeps pages and the read API working, refuses writes with the host's message, and skips
  scheduled syncs; members can still leave. The core has no delete-workspace action yet; when
  one is added, it stays open to owners in a read-only workspace.
- A link from `brandAllowance` or `workspaceLinks` that isn't a path on this host or an `http` or
  `https` URL is dropped.
- `GET /api/auth/get-session` answers the session cookie with a session that includes the
  signed-in user's id and email, and with no session (never a sign-in redirect) without one.

(1) Added with the billing hooks: `brandAllowance` and `workspaceLinks` in #63,
`workspaceAccess` and the documented session check in #67.

(2) Added with the audit log, ADR 0061.

(3) Added with its fairness rules in ADR 0008, "Amended at build". Over 2 seconds
(`SYNC_CONCURRENCY_TIMEOUT_MS`), or an answer that isn't a whole number of at least 1, is a failure.

(4) Added after identity providers, [ADR 0064](0064-saml-sign-in.md), whose sessions `get-session`
doesn't know.

(5) Its own page, not a form in the core: a host's page already knows who's signed in
(`GET /api/signed-in`) and what it may ask them. Over 2 seconds (`FEEDBACK_TIMEOUT_MS`) or an unsafe
link is a failure. It never falls back to the public issue a self-hosted install links to: that would
send a host's customer, and what they write, somewhere public.

**What breaks a service.** Each of these is a breaking change:

- removing or renaming a service, or a field of its input or its answer;
- narrowing what the core accepts from a service (an answer field made required, a value it no
  longer allows);
- widening what the core passes a service in a way the host's existing code must handle (a new
  role, a new argument it must read);
- changing a failure mode: when the core asks, whether a throw fails open or closed, what is
  locked while it's asked, or a timeout.

**How a service changes.** An additive change (a new optional service, a new optional field the
core ignores when absent) ships in a minor release. A breaking change ships under a new service
name, or a version field on the service, beside the old one; the old one is deprecated for at
least one minor release before it's removed; and the changeset says so in words a host can act
on.

## Consequences

- A hosted deployment can move to a new core release knowing which changes can affect it: the
  `plugin-api` changesets say so.
- A failure mode is a decision made in an ADR or a review, not a side effect of where a `catch`
  happens to sit, and a test with a fake plugin pins each one.
- A new service needs its row here, with its failure mode, in the same pull request that adds it.
- Keeping a deprecated service working for a release costs some duplicate code in the core.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026.

- A throwing `brandAllowance` fails closed: the brand isn't added until the host can answer. A
  host's outage delays adding a brand, which can wait, rather than letting a workspace past its
  limit. `workspaceAccess` stays the opposite, so an outage never locks anyone out of their data.
