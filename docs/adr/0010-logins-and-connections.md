# 0010. Logins and connections, many to many

- Status: Accepted
- Amended by: [0012](0012-brand-not-client.md): the client is a brand, and a target shown
  beyond the team is `shared`.
- Amended 2026-12-10: a connection with no login at all never shows "Needs a login" and never
  counts as down (see the note under Decision).
- Date: 2026-12-07

## Context

ADR 0004 makes a connection one platform account for one client and stores its credentials on
it; the credential store built in #54 seals them in `connection_credentials` under ADR 0006's
context `connection:<id>:credentials`.
So every account carries its own login, and one login can serve only the accounts it was added
for.

Agencies don't work that way. One Google login reaches dozens of clients' Google Ads and GA4
accounts, and as an agency grows it runs into per-user limits on how many accounts one login can
hold, so it adds a second and third Google login. The same account can then be reachable from more
than one login, and a login can be removed or lose access to one account while the others carry
on. Tying a token to each account breaks when tokens rotate under it.

Nothing is stored yet (no connector has shipped), so the model can change now without migrating
data. This ADR amends ADR 0004 and 0006; all three were accepted together on December 7, 2026.

## Decision

### Two things, linked

- A **login** is one authorization with a platform: a Google user, a Meta business user, a
  Klaviyo API key, a Shopify shop's token. It belongs to the whole workspace (EJ, December 7,
  2026), so any of the workspace's clients can use it. It holds the sealed credentials and has a
  status (`ok`, `reauth_required`). It records a label and an identity key, so adding the
  same login twice updates it instead of making a duplicate. The connector defines the key: the
  platform's user id for OAuth logins (a Google account id, a Meta user id); for an API key or a
  shop token, which name no person, a fingerprint of the key (a keyed hash, never the key). Two
  different keys for one account are two logins, so a second key can be a fallback.
- A **connection** stays one platform account for one client (ADR 0004), with its zone, currency,
  API version, `enabled` and `in_reports`. It holds no credentials.
- **`connection_logins`** links them, many to many: a connection lists the logins that can reach
  its account, in priority order. A login can serve any number of connections in its workspace,
  across clients.

Tables, all with `workspace_id` and RLS (ADR 0001):

| Table               | Key                                           | Holds                                                                            |
| ------------------- | --------------------------------------------- | -------------------------------------------------------------------------------- |
| `logins`            | (`workspace_id`, `id`)                        | provider, label, identity key (unique per workspace and provider), status        |
| `login_credentials` | (`workspace_id`, `login_id`)                  | sealed credentials, `expires_at`; replaces `connection_credentials`              |
| `connection_logins` | (`workspace_id`, `connection_id`, `login_id`) | `provider`, `priority`, `last_ok_at`, `failures`, `not_before`, last error class |

`connection_logins` carries `provider` with composite foreign keys to
(`workspace_id`, `id`, `provider`) on both `connections` and `logins`, so a login can only be
linked to a connection of its own provider.

Credentials are sealed with the context `login:<id>:credentials` (ADR 0006's rule, new subject).

### Syncing

- A sync tries the connection's logins in fixed priority order (EJ: order doesn't matter, so the
  simplest, predictable rule), skipping logins that are `reauth_required` and links still inside
  their `not_before`. When a login fails in a way that belongs to the login or the link, the same
  run moves on to the next login; only when none is left does the run fail.
- Failures land where they belong:
  - **The login is dead** (`ReauthRequiredError` after the one re-refresh #55 already does): the
    login goes to `reauth_required` for every connection that uses it, and the run tries the next
    login. `ReauthRequiredError` now means only a failure of the identity itself (an invalid or
    revoked grant, a missing scope on the whole login). A denial for one account must be
    `AccessDeniedError`, and each connector's contract tests check that it classifies the two
    correctly, because the wrong one would stop a shared login for every client.
  - **This login can't reach this account** (a new SDK error, `AccessDeniedError`): only the link
    fails. It backs off like a failing sync (2^failures minutes, up to a day) through its
    `not_before`, and is tried again after that, so access granted again recovers without a
    person. The next login is tried in the same run.
  - **A quota tied to the login** (the connector says which: Meta's limits are per user token):
    the link waits out the reset in `not_before`, and the next login is tried. **A quota tied to
    the account** (Google Ads' developer token, GA4's per-property tokens): on the stream, as
    today (#55), since another login wouldn't help.
  - **Everything else**: on the stream, as today.
- Reauth lives on the login, not the stream: a sync no longer writes `reauth_required` to
  `sync_state`, and the dispatcher (`dueSyncs` in `packages/db/src/system.ts`) reads login status
  and link `not_before` instead. A connection is skipped only when every one of its logins is
  `reauth_required`, or it has none; when every linked login is `reauth_required` it shows
  "needs a login" in the UI. _Amended 2026-12-10:_ a connection with no login at all (the demo's,
  a CSV upload, or any source that needs no credentials) never shows "Needs a login" and never
  counts as down. It shows "Loaded" once it has data, or its streams' state, matching
  `docs/ui.md`. A connection whose links
  are only backing off stays due, so its links get retried. Reconnecting a login therefore fixes
  every connection it serves at once, with nothing per stream to clear.
- **The token-refresh lock moves to the login** (`credentials:<workspace>:<login>`). Two
  connections that share a login must never both spend its refresh token; locking per connection,
  as #54 does, would let them.

### Adding a login

Adding a login lists the accounts it reaches (the SDK's `listAccounts`, #34). Accounts that match
an existing connection (same provider and external account id) are offered as links, and the rest
for assigning to clients, which creates connections. Nothing is linked or created without the
person confirming it, and only for clients they may manage: a login added while working on one
client never quietly becomes another client's fallback.

### Removing a login

Removing a login deletes its credentials and links, and says first which connections would be
left with no login. Those stay, with their history, and pause until another login is linked.

Removing a login doesn't revoke the token at the platform automatically. RFC 7009 and Google
recommend that an app revoke tokens it no longer needs, but a platform revoke reaches further
than the login being removed: Google's ends the whole grant for that user and OAuth client, which
covers Google Ads, GA4 and Search Console at once, every Cloud workspace that shares the client,
and any other install (staging and production, say) set up with the same client. Backcast can't see
all of those, and checking the ones it can see would race with a new login and tell one tenant
whether another holds the same identity. So removal deletes Backcast's copy of the credentials and
links, and the UI links to the platform's own page for removing app access, where the person who
owns the login can revoke it knowing what that ends.

### Connector SDK changes

- `CredentialStore` is keyed by login id, not connection id. `freshCredentials` and the connector's
  `refresh` hook are otherwise unchanged; the context gets `loginId` beside `connectionId`.
- `listAccounts` takes a login's credentials with no connection.
- A new `AccessDeniedError` for "these credentials work, but not for this account", and
  `ReauthRequiredError` narrowed to failures of the identity itself.
- `QuotaExhaustedError` says whether the quota is tied to the login or the account.
- An `identityKey` hook gives a login's identity key from its credentials.

Shopify fits without special cases: a shop token is a login that reaches one account.

## Consequences

- An agency connects each platform login once and assigns its accounts to clients, instead of
  authorizing every account separately.
- Losing one login, or one login's access to an account, falls over to another login when there
  is one, and is fixed once when there isn't.
- Credentials and their lock move from connections to logins: `connection_credentials`, the
  `credentialStore` in `packages/db` (#54), `syncConnection` (#55) and the dispatcher's
  `dueSyncs` (#56) change. The SDK changes are
  small but they are contract changes, so they land in their own PR first.
- A login serving many connections concentrates API calls on one identity, and the same
  identity can be a login in several workspaces (one person in two Cloud agencies, say), where
  platform limits like Meta's per-user ones apply to the identity, not to a Backcast login. ADR
  0008's per-workspace cap bounds only one workspace's share of that. There is no concurrency cap
  per login or per identity to start with: connectors read the platform's usage headers (Meta's
  business use case usage) and slow down before the limit, and a login-tied quota fails over to
  the next login (above). If real usage shows a need, a cap per identity is a pg-boss group keyed
  on the identity, added later.

## Open questions

None left. EJ decided login order and scope; the cap and revoking follow the reasoning above,
which EJ asked for.

## Amended at build

1. **Google scopes granted, recorded on the login.** A Google sign-in asks with
   `include_granted_scopes=true` (incremental authorization), so a product added later extends the
   same Google grant instead of starting a new consent. Google's consent screen lets people untick
   scopes, so the callback reads back the `scope` the token response lists and keeps it on the
   login as `logins.granted_scopes` (migration 0080; null for a paste or a login made before it).
   A sign-in that didn't grant the product's scope adds no login and says so
   (`?oauth=scope`). Signing in again or pasting replaces the recorded scopes, as it replaces the
   credentials.
2. **One Google sign-in for several products.** "Connect Google" (`connections/new/google`) asks
   once for the union of the chosen products' scopes. A login still serves one provider's
   connections (the composite keys above), so the callback saves one login per chosen product
   Google granted, each holding the same grant's credentials and its granted scopes, keyed by the
   same Google identity, and goes on to pick each product's accounts. A product whose
   scope wasn't granted, or whose login fails, is skipped with a reason. Nothing about how syncs
   pick, fail over or mark logins changes.
3. **Every product's accounts picked at once.** After a "Connect Google" sign-in, one page lists
   each product's accounts from its own login, and one submission connects each ticked account
   with that product's login, as its own picker would: one product failing stops none.
4. **Logins added and mapped from Integrations** (EJ, 2026-12-16). A login can be added once for
   the whole workspace on Settings, **Integrations**, with no brand: pasted for the connectors with
   no app (Choozle, HubSpot), proven and sealed exactly as on a brand's Add a connection. Each
   row lists the workspace's logins for its connectors, and **Map accounts** lists the accounts a
   login reaches (`listAccounts`) with a brand to choose for each, on "Don't map" until the person
   chooses. Choosing a brand runs the same `connectAccounts` a brand's picker does: a new
   connection, or this login linked to the brand's existing connection to that account. Only owners
   and admins, and only the workspace's own brands.
5. **Removing a login from Integrations** (EJ, 2026-12-16). The login's page ends with **Remove
   login…**, which lists the connections it's the only login of before the person confirms.
   `removeLogin` deletes the login, its credentials and links (they cascade), under a row lock so
   a connect holding it finishes first, and leaves those connections with their history, paused
   until another login is linked. Nothing is revoked at the platform, and the words say so.
6. **Signing in from Integrations** (EJ, 2026-12-16). Where a platform has an app set up (or, for
   Google, this server's own client), its row offers **Add a <connector> login** for each
   connector, which signs in with no brand: the OAuth state's `brandId` is optional, and a
   sign-in without one saves the login exactly as a brand's does, then goes on to map its accounts
   instead of picking them for one brand. "Connect Google" (several products at once) and Google
   Sheets stay a brand's: neither starts without one.
7. **The platform's own page, linked** (EJ, 2026-12-16). **Remove login…** links the platform's page
   for removing app access where the platform documents one (`revokeAccess` in
   `apps/web/lib/revoke-access.ts`): Google's third-party apps and services for every Google
   product, Meta's business integrations, Shopify's admin apps, LinkedIn's permitted services and
   HubSpot's connected apps. TikTok's is inside Business Center with no address of its own,
   Klaviyo's in each account's integrations, Microsoft's unconfirmed, and Choozle uses API keys:
   those get the words without a link. The link opens in a new tab and says that removing access
   there can end more than this login.
