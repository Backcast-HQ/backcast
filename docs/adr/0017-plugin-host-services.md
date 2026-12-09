# 0017. Plugin host services

- Status: Proposed
- Extends: [0003](0003-repositories.md): records the host services in `packages/plugin-api`, how
  each one fails, and how they may change.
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

| Service                         | Asked                                                             | If it throws or fails                                                         |
| ------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `masterKeyring`                 | Worker: at startup. Web: when the vault is first needed.          | Throws or takes over 30 s: the worker exits; the web app retries on next use. |
| `auth.allowSignUp`              | On a password sign-up, under the lock that serializes sign-ups.   | Fails closed: no account is made.                                             |
| `auth.allowSocialSignUp`        | On a Google or Microsoft sign-up.                                 | Fails closed: no account is made.                                             |
| `slugPolicy`                    | When someone makes a workspace (not the demo), after core checks. | Fails closed: the slug is refused.                                            |
| `brandAllowance` (1)            | When a brand is added, in its transaction, under a lock.          | Fails closed: the brand isn't added.                                          |
| `workspaceAccess` (1)           | Once per request for the workspace being viewed.                  | Fails open: the workspace stays fully usable, and the error is logged.        |
| `workspaceLinks` (1)            | On each page of the workspace.                                    | No host links show, and the error is logged.                                  |
| `GET /api/auth/get-session` (1) | By a host's own pages on the shared host.                         | Not a service: a core endpoint that stays enabled (below).                    |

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
  scheduled syncs; members can still leave and owners can still delete the workspace.
- A link from `brandAllowance` or `workspaceLinks` that isn't a path on this host or an `http` or
  `https` URL is dropped.
- `GET /api/auth/get-session` answers with a session that includes the signed-in user's id and email for the session
  cookie, and with no session (never a sign-in redirect) without one.

(1) Added with the billing hooks, in progress: `brandAllowance` and `workspaceLinks` in an open
pull request, `workspaceAccess` and the documented session check in a pull request to follow, stacked on that one. This
ADR records them as specified; the rows are checked against the code as each merges.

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

## Open questions

- Whether a throwing `brandAllowance` should fail closed (as built in the open pull request) or
  open, like `workspaceAccess`. Closed means a host's outage stops brands being added until it's
  back; open means it lets one past a limit.
