# 0020. Share links

- Status: Accepted
- Extended by: [0059](0059-published-reports-for-plugins.md): a plugin can make a link, and a page
  can be laid out for a renderer to print.
- Extends: [0011](0011-engagements-and-efforts.md), [0012](0012-brand-not-client.md): a share
  link is a reader outside the team, so it only ever gets shared targets.
  [0017](0017-plugin-host-services.md): in a read-only workspace a shared page still counts its
  views, and links can still be revoked.
- Date: 2026-12-09

## Context

A team reports to people who don't sign in to Backcast: a brand's owner, a marketing lead, a
board. Today the only way to send them a report is to print it to a PDF and attach it. The open
source core should let a team send a read-only link instead, with no login for the reader. White
label share pages, custom domains and reader logins are PRO (ADR 0003) and aren't decided here,
but this design must leave room for them.

The maintainer's earlier tool has share links. What it does well, and what this design keeps:

- a token of 256 random bits, stored as its SHA-256;
- one page for every link that doesn't open (unknown, revoked, expired, report gone), so a stranger
  can't tell which links exist;
- `noindex` and `no-referrer`, so the token stays out of search engines and other sites' logs;
- an optional label and an optional last day, and a count of views with the last one's time;
- revoking takes effect on the next request.

Where it falls short, and what this design does instead:

- It sealed every token with one app-wide key, outside any vault. Here the copy goes through the
  same vault as connector credentials (ADR 0006): a per-workspace data key wrapped by the master
  key, with the link named in the sealed value's additional data, so a sealed token copied to
  another row or workspace won't open.
- Its token was looked up by the hash in an index, not compared in constant time.
- Nothing limited how fast anyone could try links or load a shared page.
- Any staff member could revoke any link, with no workspace check.
- A link's last day ended at midnight in one fixed time zone for every client.
- Its PDF needed a separate headless-browser container and a signing secret.
- Shared pages were light only, and had no print styles of their own.

Two more facts shape the design. Another change (ADR 0019, proposed separately) is adding saved
reports from a report builder, so a link must not be tied to the one monthly report that exists
today. And a host can make a workspace read only (`workspaceAccess`, ADR 0017).

## Decision

**A link points at a shareable view.** A view is a reference: a `kind`, an `id` and the saved
`controls` that kind takes. Every view belongs to exactly one brand, and the link stores that
brand too.

| Kind             | `id`         | `controls`                                             |
| ---------------- | ------------ | ------------------------------------------------------ |
| `brand_report`   | the brand    | `month`: `latest` (rolls forward) or one `YYYY-MM`     |
| `brand_overview` | the brand    | `range`, `compare` and `metric`, as the Overview takes |
| `saved_report`   | saved report | none: the report's own controls, as published          |

Each kind's controls are a Zod schema in the web app, checked when a link is made and again every
time it opens; a link whose controls no longer parse doesn't open. No kind has an internal-targets
control, so a link can't ask for them. A new kind is a new value in the table's check constraint
and a resolver in the web app; the table, the token and the public page don't change.

**What a reader may change.** Exactly the controls the view's definition marks interactive, each
starting at the value saved with the link; locked controls stay as saved. A saved report's builder
marks each control (date range, comparison, dimension filters and so on) interactive or locked in
the report's definition (ADR 0019). The monthly report and the Overview have no builder definition
yet. Until they become starter reports, the monthly report's one interactive control is its month
(another complete month, one of those the team's page offers), and the Overview's are its date range
and comparison; the Overview's charted metric is locked. A reader's choice lives only in the page's
URL. The server checks it against the view's control definitions, ignores every other parameter, and
never lets it widen the scope: it stays inside the link's brand, with shared targets only, and never
changes the link.

**Who reads what.** A shared view reads through the semantic layer as the reader `shared` (ADR
0011), always. The scope comes from the link's row: its workspace, its brand and its view. From the
URL, only the token and values for the view's interactive controls, each checked by its definition
(above), reach the query, so a reader can't widen the scope with a parameter. The type the loader
takes has no way to say `internal`, and a database test proves that an internal target never comes
back through a link.

**Tokens.** A link's token is `<link id>_<secret>`: a 16-character public id that finds the row,
and 32 random bytes (base64url, 43 characters). A SHA-256 of the secret checks the link, compared
with `timingSafeEqual`, as API keys are. So the team can copy a live link again later, the whole
token is also kept sealed by the vault with the workspace's data key (`token_sealed`, ADR 0006),
under the context `share-link:<link id>:token`. Opening a link never reads the sealed copy; it's
opened only when a member asks to copy a live link they may see. Neither the token nor its sealed
copy is ever logged.

**The table.** `share_links` carries `workspace_id`, row level security with the usual
`workspace_isolation` policy, and a `system_all` policy (ADR 0018). Columns: the link id, the brand,
the view (`view_kind`, `view_id`, `controls`), an optional label, the secret's hash, the sealed
token, who made it and when, an optional `expires_at`, `revoked_at`, `view_count` and
`last_viewed_at`. Revoked links are kept, so the list shows who had access and until when. Deleting
a brand deletes its links; archiving one stops them.

**Opening a link.** The token is checked as `backcast_system`, the one named system method
`shareLinkByToken`, because the workspace isn't known until the link is found. It answers the
workspace, the brand and the view, or nothing: unknown, malformed, wrong secret, revoked, expired
and archived brand all look the same. The page then reads inside that workspace with
`withWorkspace`, as `backcast_app` under row level security, exactly as the query API does with an
API key. Every request checks the row again, so a revoked or expired link stops at once.

**Expiry.** A link may run through a chosen day. It stops at the end of that day in the brand's
reporting time zone, the zone every number in the report is counted in.

**The public page.** `/r/<token>` sits outside the signed-in app:

- no session cookie needed, and none read; no workspace nav or links into the app;
- `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, a `noindex` robots meta tag,
  and `Cache-Control: private, no-store`;
- every link that doesn't open gets the same 404 page, which names no workspace or brand;
- requests are rate limited per client address, in the proxy, with the same in-process `Throttle`
  and trusted-proxy rule (`BACKCAST_TRUSTED_PROXY_HOPS`) that sign-in uses (60 a minute; over it,
  a 429 with `Retry-After`);
- light and dark follow the reader's system setting, and the page prints in light;
- a footer says "Powered by Backcast", linking to backcasthq.com with `rel="noreferrer"`.

**Print and PDF.** The page has **Print or save as PDF**, which uses the browser's print dialog, in
light whatever the screen shows. No renderer service or signing secret is needed, so every
self-hosted install has it. A server-made PDF, for scheduled reports, is PRO's to add.

**Subdomain mode.** With `BACKCAST_WORKSPACE_DOMAIN` on, the shared host (`BACKCAST_BASE_URL`)
serves `/r/<token>`, as it serves sign-in; a workspace's host redirects `/r/...` there. A link then
doesn't say which workspace it came from, and keeps working if the workspace's address changes.

**Read-only workspaces.** Links keep opening in a read-only workspace, and the page never asks the
host (`workspaceAccess` is about changing a workspace, and a shared page changes nothing but its
view count). Making a link is a change, wrapped in `workspaceAction`, so it's refused with the
host's message. Revoking stays open, like leaving: a read-only workspace must still be able to cut
off access.

**Roles.** Any member makes links: sending a report is ordinary work. Owners and admins see,
copy and revoke every link in the workspace; a member sees, copies and revokes their own.

**Edition line.** The core has links for every view, the public page, print and the footer. The
page's frame (header, footer, not-found page) is one component that takes the brand's name and the
view's title, so a host could later dress it with its own branding through a plugin-api service.
No such service is added now; PRO's white label pages, custom domains and reader logins will
propose theirs when they're built.

**Behind a flag until it all ships.** The team's screens come before the public page, behind
`BACKCAST_SHARE_LINKS=on`, off by default, and so does the page at first. A small change of its own
removes the flag once the page has run on main, so turning share links on is one clean commit.

## Consequences

- A team can send any brand's report or Overview to someone without a login, and cut it off at
  once.
- The team can copy a live link again whenever it's needed. A leaked database alone holds no working
  link; it takes the database and the master key together.
- Saved reports from the builder get links by adding a kind and a resolver, not a new table.
- Every shared page is a database read with no sign-in. The rate limit and `no-store` keep that
  bounded; as with sign-in, several web processes each count their own requests.
- The core makes no server-side PDF; printing depends on the reader's browser.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026, and settled its open questions:

- Any member of the workspace makes links. Owners and admins see, copy and revoke every link;
  members see, copy and revoke their own.
- A reader gets exactly the controls the view's definition marks interactive, with their saved
  values as defaults; locked ones stay fixed. Choices are checked on the server against the
  definitions and never widen the scope: the link's brand, shared targets only, and no other query
  parameter. Until they become starter reports, the monthly report's one interactive control is its
  month and the Overview's are its date range and comparison.
- The token is kept sealed with the workspace's data key, beside the hash used to check it, so the
  team can copy a link again. Neither is ever logged.

## Saved reports (December 11, 2026)

Migration 0045 adds the `saved_report` kind, as the Consequences foresaw: a check-constraint value
and a resolver, no new table. Its `id` is the report and its `controls` are empty, since a saved
report carries its own control definitions (ADR 0019). A link is made only to a report of its brand
that has a published version, and always opens the latest published version, never the draft. Its
reader gets the report's interactive controls and its pages, read with the report's own schema, and
shared targets only. Deleting the report revokes its links in the same transaction. Links are made
and listed on the report's own page.

## Brand links retired (December 11, 2026)

Links are made to saved reports only (#185): the brand's Overview lost its Share and its Sharing
tab went, and the form takes no brand kind. The `brand_report` and `brand_overview` kinds stay in
the check constraint and their resolvers stay, so every link already sent opens until it's revoked
or expires; they are listed under Older brand links on the brand's Reports page.

## Amended at build

1. **A link ends with its maker's membership** (EJ, 2026-12-26). Migration 0036 set `created_by`
   null when its member left, so a removed member's links kept working, with no end by default.
   Now `removeMember` (team.ts), which both removing someone and leaving go through, sets
   `revoked_at` on every link they made in that workspace, expired ones too, in the same
   transaction as the membership's delete and before it clears `created_by`. The rows stay as the
   record. The same step revokes their API keys (ADR 0021) and the invitations they sent that
   aren't accepted. The remove and leave confirmations say how many will stop working
   (`memberAccess`). Accounts are deleted only by the workspace purge, and only for people left in
   no workspace (ADR 0039), so no account is deleted while it still has links to revoke.
2. **Roles** (EJ, 2026-12-26). Making and revoking links is for owners and admins, replacing "Any member makes links" (Roles,
   and the first point settled at acceptance), as the maintainer decided. A link opens a report to
   anyone without signing in, which is more than a member's role should reach; deleting a report, which revokes its
   links, is likewise kept from members unless they made it and it was never published (ADR 0019,
   "Amended at build: roles").

   - `makeShareLink` and `revokeLink` refuse a member before touching anything, inside the
     transaction that would make or revoke the link, with the role that transaction read.
   - A member's **Share** opens a dialog saying owners and admins make links. Revoking stays open in a
     read-only workspace, for owners and admins.
   - Links a member made before this keep working. The member still sees and copies them (copying
     changes nothing), but can't revoke them; their cards say an owner or admin can. Owners and admins
     see, copy and revoke every link, as before.

3. **Links a plugin makes** (ADR 0059, migration 0120). A link has a member who made it or a plugin
   (`plugin`, its name), never both. Point 1 has nothing to act on for a plugin's link, so it
   outlives every member; owners and admins see, copy and revoke it as any other, and the plugin
   can revoke only its own.
4. **A link ends when its maker's access narrows** (ADR 0060). Changing someone's brands
   (`setMemberAccess`) revokes, in the same transaction, the links they made to a brand they've lost,
   and making them a client revokes every link of theirs, as removing them does. The page that makes a
   link holds the maker's membership until it's saved, so a change at the same moment waits and then
   finds it.
