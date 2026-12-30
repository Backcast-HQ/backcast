# 0063. A white-label frame and custom domains

- Status: Accepted (2026-12-27)
- Extends: [0017](0017-plugin-host-services.md) with three host hooks (`frame`, `customHost`,
  `customOrigin`); [0020](0020-share-links.md) and [0029](0029-brand-theme.md), whose shared frame
  a host may now put its own name, logo and footer on.
- Amends: [0007](0007-auth.md): a second kind of session, held to one workspace, beside Better
  Auth's.
- Amended by: [0065](0065-sign-in-that-recognizes-you.md): a new password ends every sign-in, on a
  custom domain too.
- Date: 2026-12-27

## Context

An agency wants its clients to see its own name, not ours, and to reach their numbers at
`reports.agency.example` rather than on our domain. Two parts: what the page says (a frame), and
which address it's on (a custom domain).

The first is presentation. The second is a security boundary, for one reason: **the agency controls
the domain's DNS**. It can point the name at a server of its own at any moment, get a certificate
for it, and read every cookie and token a browser sends there. Someone else can do the same to it: a
lapsed domain, a stolen registrar login. So whatever a browser holds for a custom domain has to be
treated as readable by whoever runs that domain, and be worth nothing outside the one workspace
whose domain it is. Someone who belongs to several workspaces must not have the others opened by one
agency's domain.

Cookie scope can't give that. A cookie only says which hosts a browser sends it to, and here the
host is the untrusted party: it can replay the cookie at any address it likes.

## Decision

### Three hooks, all optional

- `frame(workspace, brand?)` answers `{ name?, logoUrl?, footer?, poweredBy } | null`.
- `customHost(host)` answers `{ workspaceId, origin } | null`: whose domain this is.
- `customOrigin(workspace)` answers `https://reports.agency.example` or null: the other direction,
  for links made where no request is on the domain (an emailed alert, a share link copied from the
  workspace's own address). `customHost` has to agree that the address is this workspace's, or it
  isn't used.

With no plugin, or with one that sets none of them, nothing changes and nothing is asked.

### A session held to one workspace

`workspace_sessions` (migration 0125) is a session that opens one workspace on one host. It is **not
a Better Auth session**: another table, another cookie (`__Host-backcast-workspace`), another lookup.
Everything built on Better Auth's session (its own routes under `/api/auth`, which list and revoke
sessions and change accounts, and any code that asks it who is signed in) doesn't know these exist,
so it refuses them without having to remember to. That is the reason for a second table rather than
a column on `sessions`: a column is a check each caller has to make.

A row holds the workspace, the user, the host, the SHA-256 of the cookie's token, and the sign-in it
came from. The rules are applied where the session is looked up, never in a page:

- It counts only on the host it was made for, and only while that host is still its workspace's.
  Presented anywhere else, the shared host included, it's nobody.
- On a custom host it's the **only** thing that counts. Better Auth's cookie and an operate-as
  cookie are ignored there, whatever the browser sends.
- `currentUser` answers the person with `onlyWorkspace` set. `myWorkspaces` then has that one
  workspace and no other, so every page, action and API route that starts from `requireWorkspace`
  is held to it.
- It ends with the sign-in it came from (a foreign key: signing out, or revoking that sign-in,
  deletes it), with the person's membership, and with the workspace. It lasts at most 14 days and is
  never renewed.

What a session reaches outside a workspace, and what this one gets:

| Reach                                          | A session held to one workspace                               |
| ---------------------------------------------- | ------------------------------------------------------------- |
| The workspace list                             | that workspace only                                           |
| Making a workspace, opening the demo           | refused                                                       |
| Invitations, to any workspace                  | refused                                                       |
| Account: password, linked accounts, sessions   | Better Auth's own routes, which don't know it                 |
| Deleting the workspace (needs a fresh sign-in) | refused: the fresh sign-in is Better Auth's                   |
| Operate as                                     | never starts, and is never recognized, on a custom host       |
| A host's own pages and links                   | not offered: they know nothing of this session                |
| API and MCP keys                               | as on the workspace's own host: a key is that workspace's own |
| That the walkthrough was seen                  | allowed: the person's own, one flag, and it opens nothing     |

What's left is what we accept: whoever runs the domain can act in **that** workspace as a member
who signs in there, for as long as that session lasts.

### Matching a host

- **Which header.** `Host`, as today, and nothing else. `X-Forwarded-Host` is never read. A reverse
  proxy must pass `Host` on.
- **What is asked.** Only a DNS name with a dot in it that isn't the shared host, the workspace
  domain or anything under it. An IP address, a single label (`localhost`, a container's name) or
  anything malformed is never passed to the hook and behaves as today.
- **The answer is checked.** `workspaceId` must be a workspace that exists; `origin` must be an
  origin, https when the install is, on **that same host**. Anything else counts as a failure. So a
  redirect built from the answer can only go to the host that was matched.
- **The cache.** A minute per host in each process, yes and no alike. Matches and misses are kept
  apart, each bounded, so requests with made-up hosts can't push out real ones or grow without end.
  Requests for one host at once share one ask, which is given up on after two seconds.
- **When the hook fails** the request is refused with a 503. This decides which site is served, and
  the alternative to "the agency's workspace" is "the shared site", sign-in form and all, on a domain
  someone else runs. An answer from the last few minutes stands in first, so a blip doesn't take a
  domain down. `/api/health` is answered whatever the hook says: a load balancer's check must not
  fail because a plugin did.
- **An unmatched host** behaves exactly as before this ADR, share links included.

### What a custom host serves

| Path                                                                         | Answer                                                          |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `/r/<token>`                                                                 | the link if it's this workspace's; otherwise not found          |
| `/unsubscribe/<token>`, `/api/unsubscribe/<token>`                           | the link if it's in this workspace's email; otherwise not found |
| the workspace's pages                                                        | as on its own host                                              |
| `/w/<another workspace>`                                                     | not found                                                       |
| `/api/assistant`                                                             | here: the browser calls it from the page                        |
| `/sign-in`                                                                   | off to the shared host, below                                   |
| `/operate-as`                                                                | not found: staff sessions stay off domains we don't run         |
| sign-up, invitations, connecting a platform, webhooks, the query API and MCP | sent to the shared host                                         |

`safeNext`, `isOwnOrigin` and Better Auth's `trustedOrigins` are **unchanged**: they don't accept a
custom host. The request asked for them to; nothing below needs it, and an origin the shared host
trusts is one more thing an agency's domain could send requests from.

### Signing in on a custom host

1. A page on the custom host with no session sets a state cookie there (`__Host-backcast-handoff`,
   32 random bytes, ten minutes) and redirects to the shared host's `/auth/start` with the host, the
   **hash** of the state, and the path to come back to.
2. The shared host signs the person in as always if they aren't, with `/auth/start?...`, a path on
   itself, as where to go next.
3. `/auth/start` matches the host again, checks that the person is a member of its workspace, and
   makes a token: 32 random bytes, stored as a SHA-256, for this user, workspace, host and state
   hash, good once and for two minutes. Someone who isn't a member is told so there, on the shared
   host; the custom host learns nothing.
4. It redirects to `https://<host>/auth/handoff#<token>`. **In the fragment**, which browsers send to
   no server and in no referrer, so the token is in no access log on either side.
5. That page takes the token out of the address bar and posts it to its own host. The post must come
   from that page (`Origin`, `Sec-Fetch-Site`). The token is spent on being presented, right or
   wrong; the session starts only if the browser also holds the state it was made for, the host and
   workspace are the ones it was made for, the person is still a member, and the shared sign-in it
   came from is still alive.

So a leaked link does nothing without the browser that began, and a link carrying an attacker's
token does nothing in a victim's browser. The way back is a path, checked at both ends; the host is
only ever the matched one.

**Signing out** on the custom host deletes the shared sign-in too, and the reverse, since the one
goes with the other. Someone running the domain can therefore sign its members out; we accept that.

Each handoff is in the workspace's audit log (`auth.handed_off`, with address and browser), and
signing out as usual.

### Links

While the request is on a custom host, or when `customOrigin` gives one, the workspace's share links,
invitation emails and connection alerts are built on that origin. So are the links a plugin makes and
sends for it (ADR 0059): share links, a path in its email, and the page to unsubscribe. Everything
else keeps today's address.

### The frame

It's asked for by the shared frame (share links, laid out to print too (ADR 0059), and their not-found
page on a custom host) and by
the workspace's layout for a client (ADR 0060). Members see the app as it is.

- `name` and `footer` are **text**: cut to 80 and 300 characters, control characters removed,
  rendered by React, never as markup. `footer: null` or absent shows none. `poweredBy` must be
  exactly `false` to drop "Powered by Backcast".
- The logo is **served by the core**, not loaded from `logoUrl` by the browser. Allowing the logo's
  origin in the Content-Security-Policy would mean the proxy knowing the frame before the page is
  rendered, a policy that differs by response, and every reader's address going to another server,
  which is what ADR 0029 turned down for brand logos. Instead the core fetches it (https only,
  through the egress guard of ADR 0040, no redirects, five seconds, at most 512 KB), accepts what a
  brand's logo may be (a still PNG, JPEG or WebP by its bytes), keeps it for five minutes, and
  serves it on the page's own origin with a logo's strict headers. `img-src` stays `'self'`. A logo
  that can't be had leaves the name.
- `null`, a throw, no answer within two seconds or an answer that isn't an object gives the core's
  own frame.

## Consequences

- A stolen custom domain is one workspace's problem, not every workspace its members are in.
- Signing in on a custom domain needs JavaScript, which the rest of the app does too.
- Someone who uses a custom domain daily is sent round through the shared host at least once a
  fortnight. If they're still signed in there it's a redirect they may not notice.
- The host must keep `customHost` fast and right: it's asked on requests, and its failure closes the
  domain.
- Certificates and routing for the domains are the host's to run.

## Amended at build

- `frame`'s `logoUrl` may also be the image itself, as a base64 `data:` URL: nothing to fetch, for a
  host that keeps logos in its own database. It's checked the same way.
- In a host's frame, a client's page titles end with the frame's name, not "Backcast". The logo sits
  on white in dark mode, as a brand's does. The tab's icon is still Backcast's.
- Reaching a custom domain with `/api/connect/start/...` adds `from=<host>` on the way to the shared
  host, which matches it again against the workspace before it's used to go back.
- The sign-in, sign-up and Google and Microsoft actions refuse on a custom domain. Nothing there
  shows those forms, but an action answers whoever posts to it.
- `backcast_system` can't update `workspace_sessions`, so nothing can extend a session or move it to
  another workspace or host. Starting one locks the workspace, then the membership, in the order at
  the top of `team.ts`, and clears only that person's own expired ones.
- An email that a workspace will be deleted keeps the usual address: canceling needs a full sign-in.
- The address a mail program's one-click unsubscribe posts to (`List-Unsubscribe`, ADR 0059) stays on
  the shared host, though the page beside it moves to the domain. A mail program follows no redirect,
  and whoever holds a domain could let it lapse or drop what's posted there; an opt-out has to work.
- `?print=1` opens a custom domain's own links there. The exception that leaves out
  `upgrade-insecure-requests` for a renderer inside the network doesn't apply: the domain is public.
- A page or an action on the domain can't set the state cookie before it leaves, so it goes to the
  shared host's `/auth/start` without a state, which sends the browser to the domain's own
  `/sign-in` for one. It's always the shared host's full address: Next follows a redirect to a path
  itself, server side, and would have shown the shared host's sign-in form under the domain's
  address. For the same reason a sign-in form on the shared host goes next to the domain's address,
  not to the path of `/auth/start`.
- The token is spent in a transaction of its own, before the session is started in another. A crash
  between the two costs the person another try; the other way round, a failure would give the token
  back.
- Another tab that asked at the same time shares the state, and once the first has signed in, goes on
  as signed in.
- `customHost` was checked on a production build as well as in `next dev`: the proxy has the matcher
  that `instrumentation.ts` made. If it ever didn't, the domain would be served the shared site, so
  check that again when Next changes how it runs the proxy.
- **A request line that names a host.** `GET http://other.example/ HTTP/1.1` gives a request a second
  host beside its `Host` header. Next 16.5 answers any line with `//` in it with a 308, before the
  proxy runs, and puts its own bound address in the URL the proxy sees. Our rule doesn't rest on
  that: the proxy refuses, with a 421, a request whose URL is neither the server's own nor the `Host`
  header's, since a rewrite to another host would make the server fetch from it. The server's own is
  what Next records as it starts, under a private name (`__NEXT_PRIVATE_ORIGIN`); without it the check
  does nothing. So a test starts the installed Next and fails if it stops recording that, and another
  sends such lines over a raw socket.
- **Changing a password.** Nothing in Backcast changes one today: there's no page for it, no reset by
  email, and Better Auth's routes for it are off or refuse. So nothing ends sign-ins because of one,
  and a password changed directly in the database leaves every sign-in as it was, on a domain or not.
  What does end a domain's session is the end of the sign-in it came from, however that ends: signing
  out, `/api/auth/revoke-sessions`, `/revoke-other-sessions` or `/revoke-session`. **Whoever adds a
  way to change a password must delete that person's other rows in `sessions`**, which takes the
  domains' sessions along. `packages/auth/test/password-and-sessions.test.ts` holds all of this, and
  fails when a password can be changed.
