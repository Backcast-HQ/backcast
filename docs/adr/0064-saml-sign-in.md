# 0064. SAML sign-in through a workspace's identity provider

- Status: Accepted (2026-12-27)
- Extends: [0017](0017-plugin-host-services.md) with two host hooks (`sso`, `requireSso`) and a core
  service (`sso`); [0063](0063-white-label-frame-and-custom-domains.md), whose sessions held to one
  workspace are the only kind an identity provider can start.
- Amends: [0007](0007-auth.md): a third way to sign in, which never makes a full sign-in.
- Amended by: [0065](0065-sign-in-that-recognizes-you.md): an account a provider made can get a
  sign-in of its own, on proof of its address, and a new password ends a provider's sessions too.
- Date: 2026-12-27

## Context

A larger customer wants its people to sign in to Backcast through its own identity provider (Okta,
Entra ID, Google Workspace), to have accounts made for them, and to be able to insist on it.

The customer runs that provider, so it can make it say anything: that whoever is at the keyboard is
any address it likes. An account here can belong to several workspaces. If an identity provider's
word opened an account, one customer's administrator could open every workspace that anyone in their
domain belongs to, and with a loose check on addresses, anyone at all.

### Why not Better Auth's SSO plugin

`@better-auth/sso` 1.7.29 matches our Better Auth and has no open advisory at that version. Its two
published ones (GHSA-5rr4-8452-hf4v, a critical SSRF, and GHSA-gv74-j8m3-fg5f, a missing role check in
registration) are fixed in 1.6.11. We don't use it for a reason of design: it ends every sign-in by
making a full Better Auth session for the account, exactly what must not happen. It also adds
registration, update and domain endpoints to `/api/auth` that nothing here needs.

## Decision

### Providers

`core.sso.register({ workspaceId, providerId?, entityId, ssoUrl, certificate, domains, defaultRole })`
creates a provider, or updates one, and answers what the customer's provider needs from us:
`{ providerId, serviceProvider: { entityId, acsUrl, metadataUrl } }`. `core.sso.remove(...)` removes
one. Both run in the web app and the worker, as `backcast_system`. A refusal is an `SsoRefusedError`
whose message is safe to show.

- `ssoUrl` is https. `certificate` is an X.509 certificate with an RSA key of 2048 bits or more that
  hasn't expired. Elliptic curve keys are refused: the library below can't check their signatures.
- A **domain belongs to one provider** (a primary key). The host must have checked that the customer
  owns it: the core can't. Public suffixes and well-known mailbox domains are the host's to refuse.
- `defaultRole` is `member` or `admin`, never owner or client.
- Removing a provider ends its sessions at once. So does changing its certificate, entity ID or
  address, since what it vouched for before is no longer known to be the customer's.

### What an identity provider can start

A session held to its own workspace (ADR 0063), and nothing else. Not a Better Auth session, on any
path. So its reach is that table's: no other workspace, no account settings, no invitations, no new
workspaces.

- It may only assert addresses in **its own registered domains**. Any other is refused.
- **An address with an account** signs in to that account, in this workspace alone. The account's
  password, its Google or Microsoft sign-in and its other sessions are untouched, and the provider
  gains nothing over them. No link is stored on the account: each sign-in is looked up by address.
- **A member** keeps their role and brands. The provider only signs them in.
- **Anyone else joins at their first sign-in**, with an account made for them if there's none, unless
  one of the rules in the next section says otherwise. An account made this way has no password, is
  marked as a provider's, and isn't marked as having a confirmed address, so it never becomes a full
  sign-in through Google or Microsoft on the provider's word.
- **Sign-up rules**: the core's own rule is "invited", and a registered provider is the workspace's
  standing invitation to its domains. A host that sets `auth.allowSocialSignUp` is asked too, and may
  refuse. An identity provider never makes an install's first account.

### Who joins, and on what terms

The provider says whose the address is. It doesn't say who made the account that uses it, or what the
workspace decided about them, and joining must not go around either.

For someone who isn't a member, **the latest invitation to that address in that workspace decides**:

| The latest invitation                               | The provider's sign-in                            |
| --------------------------------------------------- | ------------------------------------------------- |
| is open                                             | accepts it, with its role and brands              |
| ran out, or was withdrawn or revoked for any reason | is refused: they need a new one                   |
| was accepted, and they aren't a member now          | is refused: they've left                          |
| there never was one, and they left or were removed  | is refused: they need one                         |
| there never was one                                 | gives the provider's default role and every brand |

Then, for whoever that lets in, the account that uses the address:

| Someone who                                                        | The provider's sign-in                                                  |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| has no account, or one a provider made with nothing added since    | joins them                                                              |
| has an account with any other way in, its address confirmed or not | is refused, until they've signed in to that account in the same browser |

- **An account with another way in may be someone else's.** With address confirmation off, anyone
  allowed to sign up can take an address that isn't theirs and wait for its owner to arrive. And a
  company gives one person's address to the next, so a confirmed one may still open to the last
  holder's password. Joining either would hand its holder the workspace. When the same browser holds a
  full sign-in to that very account as the answer arrives, both proofs are there: the address is
  marked confirmed if it wasn't, and they join. A session a host's staff started as someone (ADR 0030),
  or one a provider started, is no such proof. The page says only that an account uses the address, and
  to sign in to it once; it leads there, and from there to the provider again. It doesn't speak of
  confirming, which would have people follow a link they never asked for.
- **Someone who has forgotten that password** can't get in until they have it back. A password reset
  (ADR 0065) is their way through, and the page that refuses them links to it. It's also the way for
  someone whose address a stranger registered first: it ends everything the stranger had.
- **Which accounts a provider made is written down** (`users.made_by_provider`), not told from an
  account having no password: an account can lose its last way in, or be made some other way, and it's
  still somebody's. (A sign-up is never seen half made: Better Auth makes the user and the password in
  one transaction, and a test fails if that changes.)
- **Two workspaces' providers can use one account a provider made**, when a domain moves from one to
  the other. Nothing crosses: each one's session opens its own workspace, can't be handed on to
  another, and neither is a full sign-in. Nobody can add a password to such an account by signing up.
  Someone who takes over a domain gets no account by it that anyone can sign in to another way, only
  ones a provider made, and by them no workspace but the one whose provider they come through.
- **Leaving holds.** A row in `membership_departures` is made as the membership ends, in the same
  transaction, and removed when they join by invitation. It's by address, so it holds if the account is
  gone too. `removeMember` is the one place a membership ends while its workspace goes on, and a test
  fails if another appears.
- **Someone who left before migration 0128** is known to have if they'd joined by invitation. If they
  joined another way, such as by making the workspace, their provider's sign-in adds them back once, as
  someone new, with the default role. Remove them then, and it holds.
- **An invitation is the workspace's word on what someone may open**, so it's never passed over, and
  its running out or being withdrawn is never a way to more. That goes for one revoked because whoever
  sent it left, was removed or may no longer invite, which says nothing about the person invited.
  Invitations aren't deleted while their workspace goes on, and a test fails if something starts to.
- **Inviting someone and their signing in take turns** (`lockInvitee`), so one can't miss the other: a
  replacement being made as they arrive is the one that counts.
- **Someone whose address changes at the provider is someone new here.** Nothing but the address ties
  a sign-in to an account, so the new one gets a new account, and what the workspace decided about the
  old one, brands, role or removal, isn't known of it. Invite the new address first to keep someone to
  the access they had, and remove the old member.

All of this is settled as the browser that asked presents its token, not at the provider's post, since
only then do the browser's cookies come too, and it's one transaction with the session. Whoever is
refused has been vouched for, so they're told which of these it is, on a page that names nobody.
Everyone else is told only that it didn't work.

### What ends a session a provider started

A rule of its own, since nothing about a password reaches it: these sessions come from the provider,
not from a row in `sessions`, so revoking a full sign-in or changing a password (ADR 0063) leaves them
alone. Each of these ends them at once, on every host, because the row is deleted or stops being
found, and never by waiting for a cookie to run out:

- **removing the provider**: its sessions go with it, by a foreign key, and so do sign-ins under way;
- **changing it**, in any part: what it vouched for before may not have been the customer's;
- **removing the member**, or their account, or the workspace;
- **turning provider sign-in off**. There's no separate "off" for one provider: a host turns one off by
  removing it. A host that stops offering `sso` at all turns every one off, and sessions made through
  any provider stop counting, on custom domains too;
- signing out, on any of the hosts the sign-in reached.

They last 14 days at most and are never renewed, so someone the customer cut off at the provider is
out of Backcast by then in any case. To have them out sooner, remove them from the workspace.

### The SAML library

**`@node-saml/node-saml`, version 5.2.0**, MIT, maintained (5.2.0 is from October 2026, with work on the
next version going on). It checks the signature and then reads **only the bytes the signature
covers**, which is the defense against signature wrapping: the content that verified and the content
that's used are the same string, not two places in one document.

Advisories, as of this ADR. None is open for 5.2.0 or for the versions it resolves to:

| Package          | Resolved | Past advisories                                                                                                                                     |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node-saml`      | 5.2.0    | GHSA-4mxg-3p6v-xgq3 and GHSA-m837-g268-mmv7 (critical, 2025): read content from outside the signature; fixed in 5.1.0                               |
|                  |          | GHSA-5p8w-2mvw-38pv (high, 2022): bypass with several root elements; fixed in 4.0.0-beta.5                                                          |
|                  |          | GHSA-vx8m-6fhw-pccw (medium, 2023): timestamps not checked on one path; fixed in 4.0.5                                                              |
| `xml-crypto`     | 6.4      | GHSA-x3m8-899r-f7c3 and GHSA-9p8x-f768-wp2g (critical, 2025): bypass by a comment in a digest and by a second `SignedInfo`; fixed in 6.0.1          |
|                  |          | GHSA-2xp3-57p7-qf4v (critical, 2024): trusted the key in the message; fixed in 6.0.0                                                                |
| `@xmldom/xmldom` | 0.8.15+  | GHSA-crh6-fp67-6883 (critical, 2022): several root nodes; fixed in 0.8.4. Several of denial of service and of writing XML, the last fixed in 0.8.15 |
| `xml2js`         | 0.6.2    | GHSA-776f-qx25-q3cc (medium, 2023): prototype pollution; fixed in 0.5.0                                                                             |

The 2025 pair is signature wrapping, in this library, eighteen months ago. That's a reason to keep
it current and to keep our own attack tests, not to write our own: every SAML library in common use
has had one, `samlify` (what Better Auth's plugin rests on) included: GHSA-r683-v43c-6xqv, fixed in
2.10.0.

**Who watches it.** Dependabot security updates are on for this repository: an advisory that covers
a version in the lockfile, the library's or one of its dependencies', opens a pull request with the
fix, and the maintainer merges it. Nothing else watches, so those pull requests aren't to be left.

**Pinned** to exactly 5.2.0 in `packages/auth/package.json`, with no range, and what it depends on by
the lockfile. A test fails if any of the four resolves to a version an advisory above covers. An
update comes as a pull request, which runs every attack below against the new version.

**Nothing in the core parses XML any other way**, here or for SAML anywhere, and there's no signature
code of our own. One file, `packages/auth/src/saml.ts`, imports the library. Before it, that file
refuses some messages by looking at their text, without parsing them; that can only turn a message
away. After it, the rules below are applied to the assertion **the library parsed from the verified
bytes**, never to the message.

### Checking a response

The library is lenient where a rule depends on the setup: a wrong `Recipient` or `Destination` is a
warning, missing times pass, and SHA-1 is accepted. So the core refuses the rest, all with the same
words to the person, and the reason only in the server's log.

By the message's text, before anything parses it:

- over 256 KB, or with a DTD, an entity declaration, a processing instruction (other than the XML
  declaration), a comment or a CDATA section anywhere;
- an algorithm other than RSA with SHA-256 or SHA-512, SHA-256 or SHA-512 digests, exclusive
  canonicalization and the enveloped-signature transform. The word `Algorithm` anywhere else, or
  written any other way, is refused too, so nothing can be spelled past the check.

By the library: an assertion that isn't **itself signed** by the registered certificate, whatever
signs the response around it; the certificate is the registered one, never the message's; more than
one assertion.

By the verified assertion:

- an `Issuer` that isn't the provider's entity ID;
- anything but one bearer confirmation, whose `Recipient` is our ACS address, whose `InResponseTo` is
  a request of ours, and whose `NotOnOrAfter` is ahead;
- an audience that isn't exactly our entity ID, or conditions that are missing, passed or not begun;
- an assertion issued over ten minutes ago, or in the future. Clocks may differ by a minute;
- an address that isn't one plain address. An encrypted assertion is refused: we publish no key.

**Each assertion works once.** It must answer a request we made, for this provider, in the last ten
minutes, and the request is deleted as it's answered. **Sign-in started at the provider is refused**:
with no request there's nothing to tie it to a browser, and anyone could be signed in to someone
else's account by a page that posts one. The person is asked to start here.

**`RelayState` is ignored.** Where to go next was saved with the request.

### The browser that asked

The response arrives as another site's post, which brings no cookies, so it can't be tied to a browser
then. The ACS makes a one-use token as `/auth/start` does (ADR 0063), bound to the state cookie set
when the sign-in began, and the browser presents both. So a response posted from an attacker's page
signs nobody in.

**Nobody is switched to another account without being asked.** A page can send any browser to
`/auth/sso/start`, and a provider its attacker runs can answer with an account of the attacker's. So when
the answer names someone other than who's signed in on the shared host, by any kind of sign-in, the
page says who they are now, who they'd be and in which workspace, and only a press of its button (a
same-origin post with the browser's state and a new one-use token) goes on. However often it's asked,
nothing made from an answer works more than ten minutes after the provider gave it. It's
asked at the end rather than before starting: only then is it known whether the sign-in would end, so
the same person going round for `requireSso`, someone coming from a custom domain, and someone signed
in nowhere are never asked, and it doesn't matter which page or link began it. Nothing is made or
joined before the answer.

The session starts on the shared host. The workspace's own host, or its custom domain, gets one of its
own through the same handoff, with that session as its parent: ending one ends the other.

### Asking for an email first

With the `sso` hook, sign-in asks for an address first. Only its **domain** decides what's next, the
identity provider or the password, so every address in a domain is answered the same, account or not.
A password can always be used instead: it opens the person's other workspaces, and is an owner's way
in when the provider breaks.

### Requiring it

`requireSso(workspace)` says that members must have come through the workspace's provider. It's
checked where membership is: on every page, action and API route that opens the workspace, for
sessions already open too. Someone who hasn't is sent to the provider.

| Who                               | With `requireSso`                                                                   |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| Owners                            | may use a password: a broken provider must not lock everyone out                    |
| Admins, members, clients          | the provider, or not in                                                             |
| Someone invited                   | may accept, then needs the provider to open the workspace                           |
| API and MCP keys                  | keep working: they're the workspace's, not a person's sign-in; making one needs SSO |
| A host's staff viewing as someone | not asked: the host started and answers for that session (ADR 0030)                 |

**When the hook fails**, the last answer stands in for five minutes. After that it's taken as yes for a
workspace that has a provider, and no for one that hasn't. Wrongly requiring it costs a member one
trip to a provider that works, and owners nothing. Wrongly not requiring it lets in the person whose
access the customer cut off at its provider this morning. With no provider there's nothing to send
anyone to, so a yes would only lock people out.

### Records

`auth.sso_signed_in`, `auth.sso_refused` (at most 20 an hour in a workspace), and
`auth.sso_provider_added`, `_changed` and `_removed`, in the workspace's own log and no other.

## Consequences

- Someone in two workspaces, one of which requires its provider, signs in twice. Neither opens the
  other, which is the point.
- An account made by a provider has no other way in. If the provider goes, an owner has to invite
  the person at another address.
- Someone with an account of their own signs in to it once before their organization's sign-in works.
  Someone who has forgotten how needs a password reset.
- No single logout, no sign-in started at the provider, no encrypted assertions, no OIDC.
- One more security-sensitive dependency to keep current.

## Amended at build

- `Destination` isn't checked. It's on the response, which needn't be signed, and the library only warns
  about it. `Recipient`, in the signed assertion, says the same thing and is held to our address.
- **The way back crosses hosts by itself, not by a form.** The page that posts the token to the shared
  host is followed by another host, and the Content-Security-Policy's `form-action` holds a form to
  its hosts through every redirect after it. The policy stays as it is: the post ends on
  `/auth/handoff` again, which goes on from there, only to `/auth/start` on the same host, where the
  host gone to is matched.
- A provider's session on the shared host stands beside a full sign-in of the same person: that
  browser has every workspace, and the provider's by its provider. When they're two people, it's asked
  first (above), and then whoever signed in last has the browser.
- Connecting a platform, which happens on the shared host, goes by whichever sign-in is there, so
  someone who came through a provider can connect one.
- A workspace's owner can't delete it on a provider's word: that needs a recent full sign-in.
- Asking a provider needs JavaScript, for the same reason the handoff does.
- On an install without workspace subdomains, a provider's session is the shared host's one sign-in to
  one workspace. Signing in through a second workspace's provider takes the first one's place there.
- `requireSso` answering yes for a workspace with no provider is taken at its word: owners get in, and
  anyone else gets a page that says why and who can fix it. Only a failure is read as no there.
- The check is in `requireWorkspace`, which every page, action and workspace route starts from. The
  assistant's two routes find the workspace themselves and ask on their own; a test reads the source
  and fails for any other that does.
- The standalone production build was tried with a signed answer, a forged one and a replay, since the
  library and what it depends on have to be traced into it.
- **A host's own pages ask `GET /api/signed-in`.** A provider's session isn't Better Auth's, so
  `get-session` calls that person signed out, and it stays so: whoever uses it would take the answer for
  a sign-in to everything. The new one says which workspace the session is held to and whether it came
  through a provider, and never counts an operate-as session. It answers on the shared host, where a
  provider's session starts, so a workspace's own host needs no more than a link there. The host's
  menu links show to that person too, but on a custom domain, which shows nothing of the host.
- A path given to sign-in as the page to come back to is one on the shared host, for a provider's
  sign-in as for a password's. It used to be taken for one on the workspace's own host.
