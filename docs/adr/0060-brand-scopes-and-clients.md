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
   before anything else unless the action opts in, so an action that does its work outside a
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
- scoped as a member: keys for every brand or for a brand outside the scope, links to a brand
  outside it, and every open invitation, since inviting takes every brand;
- widened, or an owner or admin made a member with every brand: nothing. A member already reads
  every brand and both kinds of target, so a key or link of theirs shows them nothing new.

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

Nothing yet.
