# 0060. Brand-scoped members and a client role

- Status: Accepted
- Extends: [0001](0001-tenancy-and-rls.md): the second policy it left room for, `app.brand_ids`.
  [0011](0011-engagements-and-efforts.md), [0053](0053-timeline-flags.md): a client is a reader the
  team reports to, so it gets shared targets and shared notes only.
  [0017](0017-plugin-host-services.md): adds the `memberScopes` host service.
  [0020](0020-share-links.md), [0021](0021-mcp-server.md): narrowing someone's access ends what
  they made that now reads more than they can, as removing them does.
- Date: 2026-12-27

## Context

Every member of a workspace can open every brand in it. An agency wants to give a client a sign-in to
their own numbers, and to give each of its people only the brands they work on. Both let someone
into a workspace who must not learn that its other brands exist, and a client is outside the team:
they must never read internal targets and notes, drafts, connections, settings, or who did what.

ADR 0001 kept workspaces apart in the database, not only in the app, because the number of query
paths grows and one missed filter leaks a tenant. The same is true here, with worse odds: the two
people share a workspace, so today's policies let every row through.

## Decision

### Who can be scoped

- `memberships.all_brands` is true (everyone today) or false, and then `membership_brands` lists
  the brands. An empty list means no brands, never all of them. Deleting a brand takes it out of
  every list; archiving one leaves it there, unlisted for everyone as today.
- Owners and admins always have every brand: they manage connections, keys and people for the whole
  workspace, and a narrowed one would be a contradiction. A check on the table says so.
- A new role, `client`: read-only, and always scoped. The table's checks refuse one with every brand.
- `invitations.all_brands` and `invitation_brands` carry the same for someone invited. Accepting
  copies what the invitation says at that moment, in the same transaction, less any brand deleted
  since. If none is left they join with no brands.

### The database enforces the scope

`withMember` is the one gate a signed-in person's reads go through. In the transaction it opens it
now sets, beside `app.workspace_id`:

| Setting           | Holds                                         | Set                                           |
| ----------------- | --------------------------------------------- | --------------------------------------------- |
| `app.member_id`   | Whose transaction it is                       | First, with the workspace, before any read    |
| `app.brand_ids`   | `*` for every brand, or an array of brand ids | With the read that finds the membership's row |
| `app.member_role` | `owner`, `admin`, `member` or `client`        | The same                                      |

Three SQL functions read them, `app_all_brands()`, `app_brand_ids()` and `app_is_client()`:

- no member and no brands set: everything in the workspace, as today. This is the worker, the
  query API and MCP with a key, and a host's own processes;
- a member set and brands not: **nothing**. A code path that opens a member's transaction and
  forgets, or fails, to set their brands reads no brand at all, rather than all of them. A missing
  role reads as a client's for the same reason;
- a malformed list raises an error.

Each table that belongs to a brand gets a second, **restrictive** policy for `backcast_app`, which
Postgres adds to the workspace policy with AND, so it can only take rows away:

- with a `brand_id`: the brand is in the scope;
- with a `connection_id` (every warehouse and raw table): the connection is one of the scope's
  brands';
- reachable only through a parent (a target's versions, a lookup's entries): the parent is visible;
- where a null `brand_id` means every brand (fields, custom metrics, lookups): everyone reads them,
  since they define what a brand's numbers mean, and only someone with every brand changes them.

The scope is read once per query, as an initplan, not per row, and for someone with every brand the
policy is a constant true. Partitioned tables carry it on the parent, as ADR 0001 has it. The
warehouse's columns, keys and grain don't change.

A test lists every table the app role can touch. A new one without a brand policy, or without a
decision about clients (below), fails CI unless it's on a short list with a reason.

### A client is refused by default

Nothing is opened to a client by a role check someone has to remember. Three layers, each enough
alone:

1. **`withMember` refuses a client** as if they weren't a member, unless its caller says
   `clients: "read"` (or `"write"`, for leaving the workspace only). A page, route or action that
   doesn't opt in answers a client with the same 404 as another workspace. `workspaceAction` refuses
   before the action runs unless it opts in, so an action that does its work outside a
   transaction (an email, a job) is covered too. A test holds the exact list of both.
2. **A client's transaction is read-only** (`SET TRANSACTION READ ONLY`) with `"read"`. Postgres
   refuses any write, and refuses to turn it back.
3. **Row level security** hides from a client, whatever the app asks: internal targets and notes,
   reports never published and every report version but the published one, and the whole of the
   tables a client has no business in (keys, links, invitations, logins, the assistant's, change
   logs, raw data). They see their own membership and account, and nobody else's.

### What a client sees

The workspace's home (their brands), and for each brand its Overview, its social posts, its
published reports with their CSV files, and its logo. Everything is read through the semantic layer
as the reader `shared` (ADR 0011), the one a share link reads as, whatever the URL asks for. Shared
notes show on the charts, without who wrote them. A Dashboard not yet published shows the starter,
as it does before anyone opens it. Settings has one page for them: what they can open, and leaving.
The assistant isn't offered: it writes, and spends the workspace's allowance.

### What a scoped member sees

Everything a member does, in their brands. In the workspace's own pages:

| Surface                                    | For a scoped member                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Brand list, switcher, home, Health         | Their brands and those brands' connections                                                          |
| Members                                    | People with every brand and people who share one of theirs, with only the shared brands named       |
| Invitations                                | None: an invited address can name another brand's client                                            |
| Saved logins, API keys, share links        | Logins their brands' connections use; keys and links for their brands. All stay owners' and admins' |
| Assistant                                  | Asks as them: its tools open the same `withMember`, so another brand is not found                   |
| Workspace fields, custom metrics, lookups  | Read, since they shape their brands' numbers                                                        |
| Platform apps                              | None: a label or client id often names a client                                                     |
| Report templates of the workspace          | Offered as today: a template is made to be used on any brand and holds no numbers                   |
| Someone's own conversations on lost brands | Kept but hidden, and back if the brand is                                                           |

**API keys and share links** belong to the workspace, not to the person: a key reads what it was
made for (every brand, or one) and a link its one view. Neither takes on its maker's scope. What
ties them to the maker is the next section.

### Changing someone's access

Only owners change a role or a scope. The next request reads the new one: nothing is cached past a
request. In the same transaction, which locks the membership first, what they made that now reads
more than they can is revoked, keeping the rows, as `removeMember` does (ADR 0020, 0021):

- made a client: every API key (the MCP key too), share link and open invitation of theirs;
- scoped as a member: keys for every brand or for a brand outside the scope, and links to a brand
  outside it;
- widened, or an owner or admin made a member with every brand: no key or link. A member already
  reads every brand and both kinds of target, so theirs shows them nothing new;
- whoever can no longer invite: every open invitation they sent, whatever their brands (ADR 0007). One
  sent as an admin to a second address of their own would make them an admin again;
- in every case, and when they're removed or leave: an open invitation to their own address, which
  could give back what was taken.

**This isn't a barrier against an admin.** "Only owners change access" keeps changes in one place; it
doesn't contain an admin, who can remove a scoped person and invite them again with every brand, as
they can already invite another admin. Making someone an admin trusts them with every brand.

The members page says what will stop working before it happens. A workspace keeps an owner with every
rule above: an owner can't be scoped, so scoping the last one is refused like demoting them.

Clients and scoped members can leave, as anyone can, and manage their own account.

### Email

Connection alerts, release notices and deletion notices go to owners and admins, or owners, so they
reach neither. A plugin's email `to: "members"` (`core.mail`) goes to the team, scoped members
included, and **never to clients**: it's written for the people who run the workspace, and a host
that means a client names them with `{ userId }`.

### For plugins

- `memberScopes?: (workspace) => boolean`: whether the invite form and the members page offer brand
  scopes and the client role. Asked when either is shown and again when one is saved. Not set, false,
  a throw, or no answer within 2 seconds: they aren't offered, and the pages look as they did.
  It fails closed for making new ones only: **scopes and clients that exist always apply**, whatever
  the service says, and an owner can still widen or remove them.
- `MembershipRole` gains `"client"`. `workspaceLinks` isn't asked for a client, so a host's billing
  link can't reach one by default.

An operate-as session (ADR 0030) runs as the member and goes through the same gate, so it has their
scope and, for a client, reads only.

## Consequences

- A missed filter in app code can't show a scoped person another brand, as it can't show another
  workspace. A new brand-owned table needs its policy, and CI says so.
- Every member's transaction carries two more settings, read with the membership itself: no extra
  round trip. Warehouse queries carry one more filter.
- App code that reads for a person must open `withMember`, never `withWorkspace`. A test holds the
  list of files in the web app that may open the latter.
- "Any member" is no longer everyone who can sign in. New pages and actions are closed to clients
  until someone opens them on purpose.
- Aggregates over the workspace that a scoped member's request computes see only their brands. The
  one that must not is the assistant's monthly allowance, so `ai_usage`, which holds counts and no
  names, has no brand policy.

## Alternatives considered

- **Scopes in the app and semantic layer only**, as ADR 0001 has it for now. Rejected: one missed
  filter among some eighty call sites shows one client another's numbers.
- **A list of brand ids in the membership row.** Rejected: nothing keeps it true when a brand is
  deleted, and an empty or null array is one mistake from meaning "all".
- **An unset scope meaning no brands everywhere**, the worker included. Rejected: every sync and key
  would have to claim every brand, which teaches the code to ask for that. Members fail closed on
  `app.member_id` instead.
- **Clients as share links with a password.** Rejected: a link is one view; a client wants their
  brand.

## Amended at build

1. **Two migrations.** 0122 adds the scopes and the brand policies (`brand_scope`), 0123 the client
   role and its policies (`client_scope`). Their downs remove the people and invitations they can no
   longer hold to some brands, rather than give them every one.
2. **`hold`.** Making an API key, a share link or an invitation locks the maker's membership
   `for share` before its role is read (`inWorkspace`'s `hold`), and `setMemberAccess` and
   `removeMember` lock it `for update` before they revoke anything. A change waits for what's being
   made and then revokes it, or goes first and the maker is refused. Postgres applies the policies on
   _updating_ to a row lock, and one that matches nothing locks nothing without a word, so each of
   these is an error if a membership that's there couldn't be locked.
   Everything that changes a workspace's people, accepting an invitation included, takes its locks in
   one order, written down once at the top of `team.ts`: the workspace, memberships, what they made,
   invitations. Out of order, someone holding links could make an owner's change fail by posting
   them. Accepting checks the address and that the link is open before it locks anything. A change
   waits two seconds for a lock at most, is run once more after a deadlock, and then says that
   nothing was changed.
3. **Fields, custom metrics and lookups** take four policies rather than one: everyone reads the
   workspace's own (a null `brand_id`), and changing or deleting one takes every brand. They, and
   report templates, stay shared with someone held to some brands, and the form says so where such a
   person is invited: don't name clients in them. A lookup's _entries_ do name other brands'
   campaigns, so the app gives anyone without every brand only those naming a value in the brand
   they're on, and counts the rest (`loadLookups`). The policy lets them all through, as the semantic
   layer matches values against them. A client's pages carry only the names of the fields and lookups
   the page itself shows.
4. **Platform apps** show only to someone with every brand: a label or client id often names a
   client. **Saved logins** show only when a connection of the person's brands uses them, since a login's
   label often names a client. **Shopify's erasure requests** and **invitations** show only to someone
   with every brand, but for an invitation to the person's own address, which leaving revokes.
5. **A client's membership row** can be deleted by them and never changed, so the one transaction a
   client may write in (leaving) can't raise their role.
6. **Who gives what.** Owners and admins invite with a scope or as a client. Only owners change either
   afterwards, as with roles. The form lists an archived brand to someone who has it, ticked, so it
   can be taken away. Choosing Client unticks it: a client gets an archived brand only if it's ticked
   for them.
7. **What a change may revoke** is said on the form as a rule, with how many keys, links and
   invitations the person made, because which of them go depends on the brands ticked. What did go is
   counted once saved.
8. **A client's Reports** list the published names and days, from `listReportsAsPublished`, never the
   draft's name. Their menu has Overview, Reports and Social posts, and in the workspace, Brands and
   Your access. A read-only workspace's notice, whose words are to the team, isn't shown to them.
9. **Cost.** On the demo's largest warehouse table (120,000 rows, read whole), the policy is inside
   the noise: 39 ms with it, for someone with every brand or with one, and 38 ms without. The plan
   keeps the primary key and the month's partition, and a test pins both.
10. **The audit log** (ADR 0061) shows nothing to a client or to someone held to some brands, since
    its events name other brands and people, and takes an event from anyone: both policies are on
    reading alone. `setMemberAccess` writes who changed whose role and brands, and each key, link and
    invitation it revokes. `withMember` carries the log into its transaction as `withWorkspace` does.
11. **Queries across brands** (ADR 0062) answer someone held to some brands for those, and a client
    for theirs with shared targets alone.
12. **Sessions as a member** (ADR 0030) needed nothing: they open the same `withMember`, so a session
    has the member's brands at each request, and one as a client changes nothing even when it was
    started with `write`.
13. **What a plugin does itself** (ADR 0059): listing published reports, making share links and
    emailing people outside read or write for the workspace, not for a person, so no scope applies to
    them. Only a plugin's own code can call them; no page, route or tool in the app does, and a test
    says so. A link a plugin made has no member behind it, so changing or removing someone neither
    revokes it nor counts it as theirs, and it's listed only for owners and admins. A `replyTo` is
    never a client's address. Outside recipients and what unsubscribes them are for the system role
    alone, so they need no brand policy. A share page laid out to print is the link's one view, as
    ever: it reads nothing about who is signed in.
