# 0040. A connector's `ctx.http` refuses private addresses

- Status: Accepted (2026-12-14)
- Issue: #71
- Amends: [0027](0027-http-request-connector.md): the HTTP request connector sends every request
  through `ctx.http` and uses this ADR's setting, not one of its own.
- Date: 2026-12-14

## Context

The connector SDK says every network call goes through `ctx.http`, so tests can replay recordings.
`ctx.http` is a plain `(request: Request) => Promise<Response>` that the platform builds: the
worker passes the global `fetch` (`apps/worker/src/sync.ts`, and `shop-redact.ts` for a Shopify
login's grant check), and the web app's connect flow passes `connectHttp()`
(`apps/web/lib/e2e-google.ts`), which is the global `fetch` too outside end-to-end runs. Nothing in
it checks where a request goes.

For connectors that call one platform's API that doesn't matter: the host is fixed in code. It
matters as soon as a person types the address. The CSV connector reads a file at any URL (ADR
0015), and ADR 0027 proposes a connector that calls any API. The web app and the worker sit next to
Postgres and, on a cloud host, the metadata service at `169.254.169.254`, so a typed URL is a
server-side request forgery (SSRF) risk: whoever can add a connection could make the server read an
internal address and show the answer as a file's columns.

Issue #65 closed that hole for CSV with its own guard, `packages/connectors/csv/src/egress.ts`:

- A socket lookup (`guardedLookup`) resolves the name once, refuses it unless every address it
  answers is public (`isPublicAddress`), and hands the socket only the addresses it checked, so a
  name that answers differently a moment later (DNS rebinding) never gets a second, unchecked
  lookup. It runs in an undici `Agent` (`guardedDispatcher`). TLS still verifies against the name.
- `isPublicAddress` accepts IPv4 ordinary unicast only (not private, loopback, link-local,
  unspecified, carrier-grade NAT, multicast, broadcast, benchmarking, documentation or reserved)
  and IPv6 global unicast (2000::/3) in no special range; an IPv6 form that carries an IPv4 address
  (mapped, compatible, translated, NAT64, 6to4) is judged by that address, and Teredo is refused.
- A socket never looks up an address written in the URL, so `guardedFetch` checks an IP literal
  itself before sending.
- CSV's `guardedGet` follows at most five redirects by hand, checking each hop.

It can't use `ctx.http`. In the web app, Next.js patches the global `fetch` and rebuilds the
request, dropping a `dispatcher` passed to it without any error, so a guard handed to `ctx.http`
would be skipped silently. CSV therefore replaces any `ctx.http` it's given with its own guarded
fetch, unless the http is marked as a replay (`replayHttp`: tests and the e2e stand-in). A
maintainer accepted that exception to the "everything through `ctx.http`" rule so the hole could
close at once; this ADR removes it.

Two gaps remain in CSV's guard. Its policy doesn't refuse cloud metadata addresses that sit in
public space, such as Azure's WireServer (168.63.129.16); the AI package's own policy
(`packages/ai/src/egress.ts`, `isMetadataAddress`) does, and ADR 0027 planned to close the gap in
its first PR. And `BACKCAST_CSV_ALLOW_PRIVATE=on`, the self-hoster's way to read files on their own
network, opens every address at once, the database included.

The AI provider base URL (ADR 0024) reuses CSV's exported `guardedDispatcher` with its own policy:
private addresses allowed by default, because local models are a core promise, and metadata
addresses always refused. It isn't a connector and doesn't use `ctx.http`.

## Decision

### Always on, for every connector

Every `ctx.http` the platform hands to connector code refuses addresses that aren't public, on every
request, for every connector. There is no `egress` option per request or per connector, and no way
for a connector to turn the guard off.

A per-request or per-connector `egress: "public-only"` was considered and rejected:

- A forgotten flag is a silent hole, and the connectors most likely to forget are new ones taking a
  URL from a person, the case that needs it.
- "Came from user input" isn't something the SDK can see. A Shopify shop domain, a Klaviyo region,
  an API host picked from a list: each is half typed and half fixed, and drawing that line per
  connector is the judgment the guard should make unnecessary.
- It costs nothing. Every built-in connector calls a platform's public API, which the guard lets
  through. The only connectors that need a private address are ones a self-hoster points at their
  own network, which the setting below covers for all of them at once.

### Enforced below any framework's `fetch`

The guard lives in the connector SDK, in a Node-only subpath, `@backcast/connectors-sdk/egress`, so
the main entry stays free of `undici` and `node:dns` for anything that imports it only for types,
errors or dates. It takes over what `packages/connectors/csv/src/egress.ts` does today:

- **`guardedHttp(options?)`** returns the `ctx.http` the platform hands a connector. It sends with
  `fetch` imported from the `undici` package, never the global `fetch`, so no framework's patch
  sits between the request and the guard. It honors the request's method, headers, body, signal
  and `redirect` mode, as the global `fetch` does, and answers with the response as is.
- **The check is in the dispatcher's connect step**, not around the request. `guardedDispatcher`
  is an undici `Agent` whose `connect` is a function: it refuses an IP literal host that the policy
  refuses (a socket never looks those up), and otherwise connects through `guardedLookup`, so the
  address checked is the address connected to. Every new connection goes through it: the first
  request and each redirect hop that undici follows (to another origin, or a literal IP). A redirect needs no loop of its own to be safe. undici's `fetch` also drops
  `Authorization` on a redirect to another origin, as the Fetch standard says.
- **The policy** is `!isMetadataAddress(a) && (isPublicAddress(a) || allowed(a))`, for IPv4 and
  IPv6 alike, applied to every address a lookup answers (one bad address refuses the name) and to
  every IP literal. `isPublicAddress` moves from the CSV package unchanged. `isMetadataAddress`
  moves from the AI package unchanged: 169.254.0.0/16, Alibaba Cloud's 100.100.100.200, Oracle
  Cloud's 192.0.0.192, Azure's WireServer 168.63.129.16, AWS's and Google Cloud's IPv6 addresses
  (fd00:ec2::254, fd20:ce::254), and IPv6 forms that carry one of those IPv4 addresses. That
  closes CSV's WireServer gap.
- **Never through a proxy.** The guarded `Agent` ignores `HTTP_PROXY` and `HTTPS_PROXY`: through a
  proxy, the lookup would check the proxy's address, not the target's.
- **A refused address is a `PermanentError`.** `guardedHttp` throws `PermanentError` ("a request
  to <host> was refused: it leads to an address Backcast may not reach"), with the refusal
  (`PrivateAddressError`, carrying the host and the address) in its `cause`, so the runner never
  retries it as a network failure and a connector that wants its own wording finds it with
  `privateAddressIn`.

### Who passes it

Each place the platform builds a context for connector code passes `guardedHttp()` where it passes
the global `fetch` today: the worker's sync (`sync.ts`), its Shopify grant check
(`shop-redact.ts`), and the web app's connect flow (`connectHttp`). Each keeps its injectable
`http` for tests. A test at each place checks that the default refuses `169.254.169.254` and a
name that resolves to `127.0.0.1`. The one exception is the browser checks under `next dev`
(`BACKCAST_E2E_FAKE_GOOGLE=on`, never in production): there `connectHttp` still falls back to the
global `fetch`, because the other platforms' stand-ins (`e2e/fake-*.mjs`) patch it. So that this
can never happen in production, the web app and the worker refuse to start when
`BACKCAST_E2E_FAKE_GOOGLE=on` (or any later e2e flag that bypasses the guard) is set with
`NODE_ENV=production`, rather than only ignoring the flag.

`ctx.http`'s type stays a plain function. A branded type that only `guardedHttp` could make was
considered: it would stop a call site from passing the global `fetch` at compile time, but every
connector test passes a plain function of recordings, so each would need a cast or a helper, and
the call sites are three. The tests above guard them instead.

Since `ctx.http` is now trusted, tests and the e2e stand-in no longer mark anything: `replayHttp`
and the CSV package's `csvTransport` go.

### Self-hosters who need an internal address

One setting, off by default, on the web app and the worker: **`BACKCAST_EGRESS_ALLOW`**, a
comma-separated list of IP addresses and CIDR ranges, IPv4 or IPv6, such as
`192.168.1.20,10.0.5.0/24,fd12:3456::/64`. Connectors may reach those addresses as well as public
ones. Loopback addresses (`127.0.0.1`, `::1`) may be listed, for a file server on the same host as
an all-in-one image; the docs say that listing one opens whatever else listens on the machine.
Metadata addresses stay refused even when listed. An entry that isn't an address or range stops the
web app and the worker at startup, naming the entry, so a typo isn't silently ignored.

A list rather than an on/off switch, because a self-hoster reading a file from `nas.lan` needs that
one server, and turning on all private addresses would also open Postgres, Caddy's admin port and
every other container to anyone who can add a connection. Addresses rather than host names,
because the check is on the address connected to; a name would be resolved and checked anyway.

One setting for every connector, not one per connector: an address a self-hoster trusts for CSV
files is as safe, or unsafe, for the HTTP request connector. The self-hosting docs carry the warning
that `BACKCAST_CSV_ALLOW_PRIVATE` carries today: anyone who can add a connection in any workspace
can make the server read a listed address.

`BACKCAST_CSV_ALLOW_PRIVATE=on` keeps working as a deprecated alias for one minor release after this
ships, read as "every address except metadata addresses", and the worker and web log a warning at
startup naming `BACKCAST_EGRESS_ALLOW`. The changeset's `Upgrade:` paragraph, and so the upgrade
notes, say so, and its `Security:` line names the metadata gap this closes for CSV links.

### The CSV connector

CSV sends every request through `ctx.http` and its `egress.ts` is deleted. It keeps what gives a
person a reason they can act on, which isn't address safety: `refuseUrl` (https only, no login in
the URL, and, when no allowlist is set, no IP literal the policy refuses, no single-label or
local-suffix host) and its redirect loop (`guardedGet`: at most five hops, each checked by
`refuseUrl`, the login header only to the login's origin). The address check under it is the
SDK's. The "One exception" note in the "Write a connector" docs goes.

The AI package keeps its own policy and request loop, and imports `guardedDispatcher`,
`isPublicAddress`, `isMetadataAddress` and `privateAddressIn` from the SDK's subpath instead of the
CSV package and itself. Its setting, `BACKCAST_AI_PRIVATE_URLS`, doesn't change: a base URL is
typed by an owner or admin for a model, not by anyone who can add a connection. (Since replaced:
see ADR 0024's "Amended at build". The AI package now reads `BACKCAST_AI_EGRESS_ALLOW` with the
SDK's exported `parseAddressRange` and checks each connection with `guardedLookup` and the
request's port.)

The Sheets connector reads through Google's API and takes no URL, so it changes nothing.

### What ADR 0027 gets

Its SSRF section shrinks to "every request goes through `ctx.http`". Its first PR (moving
`isMetadataAddress`, refusing metadata addresses in CSV's policy, exporting a guarded fetch that
takes a method and a body) is done by this ADR. `BACKCAST_HTTP_ALLOW_PRIVATE` is replaced by
`BACKCAST_EGRESS_ALLOW`. Its own rules on top stay its own: https only, same-origin redirects for
GET and none for other methods (it sends `redirect: "manual"` and follows by hand), no proxies and
no ignoring TLS errors.

### Out of scope

Requests the web app makes outside connector code, such as the OAuth code exchange in
`app/api/connect/callback`, go to fixed platform hosts and keep the global `fetch`.

## Consequences

- A connector author doesn't think about SSRF: whatever URL a connector fetches, `ctx.http` can't
  reach the database, another container or the metadata service, in the worker or the web app,
  through any redirect or DNS answer.
- The "everything through `ctx.http`" rule has no exceptions again, and ADR 0027 needs no guard of
  its own.
- The SDK gains two dependencies, `undici` and `ipaddr.js`, in its Node-only subpath. The moved
  code (from the CSV and AI packages, AGPL-3.0) is relicensed Apache-2.0 with the SDK. Its git
  history shows only EJ, the copyright holder, wrote it, and EJ approved the relicense.
- A self-hoster who used `BACKCAST_CSV_ALLOW_PRIVATE=on` should move to `BACKCAST_EGRESS_ALLOW`
  before the alias goes. Their CSV connections keep working meanwhile.
- A connector that one day needs a private address by design (a connector for a tool self-hosters
  run on their own network) needs that address in `BACKCAST_EGRESS_ALLOW`; there's no per-connector
  way round it.
- Tests change only where they marked an http with `replayHttp`.

Implementation, one PR after this is accepted: the `egress` subpath with its tests (the CSV
package's range, rebinding, redirect and literal tests moved, plus tests for metadata addresses,
the allowlist and its parsing, IPv4-mapped IPv6, a redirect undici follows to a private address,
and a redirect to a literal IP); `guardedHttp()` at the three call sites with a test at each; CSV on
`ctx.http` with `egress.ts` deleted; the AI package's imports; the docs ("Write a connector", the
CSV page, self-hosting settings, upgrade notes) and `docker/compose.yml` and `.env.example`.

## Open questions

None. EJ settled them on acceptance:

- **The old CSV setting** stays as a deprecated alias for one minor release.
- **The relicense** of the moved code to Apache-2.0 is approved.
- **Loopback** may be listed in `BACKCAST_EGRESS_ALLOW`.
- **The changeset** keeps its `Security:` line.

## Amended at build

- **The allowlist parser is exported.** `parseAddressRange` reads one address or CIDR range as
  `BACKCAST_EGRESS_ALLOW` does and returns a test for addresses, so the AI package reads its own
  allowlist, `BACKCAST_AI_EGRESS_ALLOW` (ADR 0024), the same way without reaching into the SDK.
  `egressPolicy` uses it; connectors' behavior doesn't change.
- **Redirects are followed by `guardedHttp`, not by undici** (December 26, 2026). undici's `fetch`
  drops only `Authorization` on a redirect to another origin, but platforms send credentials in
  headers of their own (`X-Shopify-Access-Token`, Amazon's client id, API key headers), which it
  forwarded. `guardedHttp` now sends each hop with `redirect: "manual"` and follows up to 20 itself,
  as `fetch` would (303, and 301 or 302 after a POST, become a GET with no body). A hop to another
  origin or scheme keeps only plain content headers (`accept`, `accept-encoding`,
  `accept-language`, `content-language`, `content-type`, `user-agent`). Each hop still connects
  through the guarded dispatcher, and the `manual` and `error` modes behave as before.
