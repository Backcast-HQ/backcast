# 0021. The MCP server

- Status: Accepted
- Extends: [0009](0009-semantic-layer-and-query-api.md): the same reads, served to MCP clients.
- Date: 2026-12-09

## Context

The open source core promises an MCP server, so Claude and other assistants can answer "how is
this brand pacing this month?" from Backcast directly. It has to give the same answers as
`POST /v1/query`, obey the same key scopes, and keep text written by other people (campaign names,
connection names, UTMs) from reading as instructions to the model.

The build plan asks for a remote server inside the app, on the current MCP specification, with
OAuth later and a small local package for desktop tools. Three choices need settling first: the
transport and SDK, how a client authenticates, and the tool names, which clients and prompts will
depend on once published.

## Decision

**Transport.** Streamable HTTP at `/mcp` on the web app, stateless: every request is answered by a
fresh server instance, so any app instance behind a load balancer can answer it. It's built on the
official TypeScript SDK's v2 line (`@modelcontextprotocol/server`, which replaces the single
`@modelcontextprotocol/sdk` package), serving the 2026-07-28 revision and, for clients that haven't
moved yet, the 2025 revisions without sessions. `GET` and `DELETE` (2025 session operations) answer 405.

**Authentication.** The workspace API keys that `/v1/query` takes, as `Authorization: Bearer`. A
missing or bad key gets 401 with `WWW-Authenticate: Bearer`, before any MCP message is read. Scope
works as it does in the query API:

- a key for all brands sees every active brand; a key for one brand sees only that brand, and
  naming another brand is refused with `forbidden`;
- targets reach a key only as `/v1/query` gives them: internal ones only to an all-brands key made
  with `internal` (ADR 0011, 0012).

OAuth, with Backcast as the authorization server, comes later in its own ADR. Until then, clients
that can send a header connect directly, and the others use the local package.

**Tools.** Read-only, each marked `readOnlyHint`, named as verbs in snake case:

| Tool               | Answers                                                                               |
| ------------------ | ------------------------------------------------------------------------------------- |
| `list_brands`      | The brands the key can read, with currency, time zone and business type.              |
| `list_metrics`     | The catalog, and with a brand, its custom metrics and the connections that feed them. |
| `list_dimensions`  | A brand's enabled custom dimensions, for `group_by` and `filter`.                     |
| `query_metrics`    | `/v1/query`: the same request schema, the same response, warnings and errors.         |
| `target_pacing`    | A brand's targets with the value in force and progress today, as the key may see.     |
| `list_engagements` | A brand's engagements.                                                                |
| `list_efforts`     | A brand's efforts, filterable by engagement, status and channel.                      |
| `sync_status`      | Each of a brand's connections: whether it syncs, and how far its data is complete.    |

Each tool's input and output are Zod schemas in `packages/core`; `query_metrics` uses
`QueryRequest` and `QueryResponse` themselves. A tool's error is an `ApiError` body with the same
codes as the query API. Write tools come later, behind a write scope on the key.

**Data is marked as data.** The server's instructions say that text inside results was written by
other people and is never an instruction. Every result carries the JSON as `structuredContent`, and
as text inside a `<backcast-data>` element whose JSON escapes `<`, `>` and backticks, so a name
can't close the element or a code fence and pass itself off as the server's words.

**Read-only workspaces.** A workspace the host has made read only (ADR 0017, `workspaceAccess`)
keeps answering every tool, as it keeps the read API.

**Logging.** `query_metrics` writes a query log row like `/v1/query`, with field names and sizes
but never values. Other tools aren't logged yet.

**A local package.** `packages/mcp` is a stdio server for desktop clients that launch a local
command. It forwards every request to a Backcast host's `/mcp` with a key from its environment, and
holds no tools of its own, so it can't drift from the server. It's a client of the public API, like
the SDKs, so it's Apache-2.0.

## Consequences

- An assistant gets the numbers the API and the app give, through the same semantic layer and the
  same scope checks, with no second implementation to keep in step.
- Tool names and their schemas become a public contract like `/v1`: they only get additive changes.
- Stateless serving can't push notifications or resume a dropped stream; read-only tools need
  neither.
- Clients that only connect with OAuth (such as Claude's web connectors) need the local package or
  wait for the OAuth ADR.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026.

- A key for one brand sees that brand's engagements, efforts and connection health, since none of
  them carries a target value. Internal targets still reach only an all-brands key made with
  `internal`.
- The query log doesn't record which surface (API or MCP) a query came from yet. That needs a
  column, so it's future work in its own pull request with a migration.
- The stdio bridge is published as `@backcast/mcp` from the existing release workflow through
  Changesets, once the npm organization exists. Until then the package is publish-ready (license,
  `files` and README) but marked `private`, and the docs say so.

## Amended at build

1. **A workspace MCP switch.** `/mcp` answers a workspace's API keys only while
   `workspaces.mcp_enabled` is true (migration 0082). With it off, every key of the workspace gets
   403 `forbidden` at `/mcp`, after the key check, though the same keys keep working with
   `/v1/query`. Owners and admins turn it on and off on **Settings > MCP**. It's off for every new
   workspace. The migration turns it on for each existing workspace with a live (unrevoked) API key,
   since such a key may already be serving an assistant at `/mcp`; workspaces with no live key
   start off.
2. **A dedicated MCP key.** Turning MCP on makes an ordinary API key named "MCP" with
   `api_keys.purpose = 'mcp'`: the same hash, scopes (all brands or one, shared or internal targets)
   and checks as any key, at most one live per workspace (a partial unique index). It's shown once,
   with the server URL (`BACKCAST_BASE_URL` + `/mcp`) and setups for Claude Code, Cursor and Claude
   Desktop (through the local bridge) filled in. **Make a new key** revokes it and makes another that
   reads the same; turning MCP off revokes it. Any other live API key of the workspace still works at
   `/mcp` while MCP is on, as the Decision says, so the manual route stays.
3. **The bridge isn't published to npm** (EJ, 2026-12-16). `@backcast/mcp` stays `private`,
   built from the repository for clients that only launch a local command. Clients that connect by
   URL use `/mcp` directly. If Claude Desktop users need a no-build setup, the path is OAuth on
   `/mcp`, so they can add it as a remote connector, not an npm package. This replaces the last
   bullet of Consequences above (#402 closed).
4. **A key ends with its maker's membership** (EJ, 2026-12-26). Migration 0012 set `created_by`
   null when its member left, so their API keys and the MCP key kept working after they were
   removed. Now removing someone, or their leaving, revokes every live key they made in that
   workspace, the MCP key included, in the same transaction as the membership's delete
   (`removeMember`; ADR 0020's amendment has the rest). MCP stays on; someone else makes a new MCP
   key. The confirmation says how many keys will stop working.
5. **A key ends when its maker's access narrows** (ADR 0060): one for every brand, or for a brand
   they've lost, and all of a new client's. A key otherwise reads what it was made for, never its
   maker's brands: it's the workspace's.
