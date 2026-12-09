# 0012. Brand, not client

- Status: Proposed
- Amends: [0001](0001-tenancy-and-rls.md), [0004](0004-core-data-model.md),
  [0009](0009-semantic-layer-and-query-api.md), [0011](0011-engagements-and-efforts.md): the entity
  they call a client is a brand.
- Date: 2026-12-08

## Context

The second level of the model is the **client**: Workspace > Client > Engagement > Effort. The word
assumes an agency. Backcast is also for in-house teams, and for them "client" is wrong: the brand
they report on is their own company, or one of its brands.

EJ decided on December 8, 2026 to call it a **brand**. The alternatives each clash with something:

- **Property** is a GA4 term, and every team connects GA4.
- **Account** collides with ad accounts and with people's sign-in accounts.
- **Store** is too narrow for a lead-gen business, or for a brand that also sells on a marketplace.
- **Business** and **project** are neutral but vague, and a project sounds like an engagement.

For Shopify businesses, the store is the brand. Agencies already speak of "our brands", and
backcasthq.com already says "each brand or client". Service businesses, such as a clinic, fit
less well, but the word still reads.

`/v1` isn't published, so the API, the MCP tools and the warehouse can still change without
breaking anyone. After the first public release this would be a breaking change, so it happens now.

## Decision

**The entity is a brand, everywhere.** The hierarchy is Workspace > Brand > Engagement > Effort.

- **Database:** the `clients` table becomes `brands`, and every `client_id` column, in the app
  schema and in `raw`, `wh` and `agg`, becomes `brand_id`. Constraints, indexes and RLS policies
  are renamed to match. One migration does it, with a down migration that restores the old names.
- **Code:** types, functions and variables follow (`clientId` to `brandId`, `listClients` to
  `listBrands`, and so on). An engagement target's `reads` value `client` (the whole brand, as
  opposed to only the engagement's efforts) becomes `brand`.
- **API and MCP:** request and response fields, filters and paths say `brand` (`brand_id`,
  `/v1/brands`). API keys are workspace-wide or **brand-scoped**.
- **App:** routes move from `/w/<slug>/c/<id>` to `/w/<slug>/b/<id>`, with no redirect, since
  nothing is published yet. Every label says brand.
- **Docs and the website** say brand.

**What stays "client".** The word keeps its other meanings, which have nothing to do with this
entity: OAuth clients (`BACKCAST_GOOGLE_CLIENT_ID`), database and HTTP clients, React client
components, and API client SDKs.

**The audience a report goes to** is the open question below. Until it's decided, target
visibility (`internal` or `client`) and API key target visibility keep their current values.

## Consequences

- One large, mechanical rename PR, like the move to the Backcast name: big in lines, small in
  risk, with the migration's up and down tests and the tenant isolation tests covering it.
- Branches open at the time need a rebase onto it. The rename lands when nothing else is open.
- `backcast-cloud` changes with it when it next pins a release. Plugin API types say brand.
- A later setting could let an agency show "Client" in place of "Brand" in the app. That would
  change only the words people see, never the model, and isn't part of this decision.

## Open questions

1. **What is a target shown to, if not "the client"?** Target visibility is `internal` or `client`,
   and that `client` is the audience a report goes to, not the entity. For an agency, that's the
   client; for an in-house team, it's leadership or the board. The options are:
   - **`shared`**: "Internal: your team only" or "Shared: anyone you report to". It's neutral and
     reads well for both kinds of team. (Recommended.)
   - **`external`**: precise, but colder, and reads oddly for an in-house team reporting upward.
   - **Keep `client`**: no change, but it keeps the agency word in the in-house team's UI.
