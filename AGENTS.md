# Backcast

Backcast is an open source marketing data platform for Shopify brands and the agencies that serve them. It pulls data from the store and every marketing channel, measures each brand against targets, and uses AI to build reports and find the stories worth telling the people you report to.

This file holds the rules every change to this repo follows, whether a person or an AI agent makes it, in any editor or agent tool. People new to the project should start with [CONTRIBUTING.md](CONTRIBUTING.md). Design decisions live in [docs/adr](docs/adr/README.md); planned and open work lives in GitHub issues. When a rule here seems to conflict with an ADR or an issue, ask a maintainer on the issue before acting.

## Editions

- Open source core (this repo, AGPLv3): connectors you run yourself, the Postgres warehouse, metric catalog and custom fields, engagements and targets, the single-brand Overview and channel dashboards, the API, MCP server and AI assistant on the user's own model and key. No brand limit.
- PRO (private repo `backcast-cloud`): white-label portal and custom domains, scheduled branded reports with AI narrative, portfolio rollups, brand-scoped roles, agency templates. PRO code never lands in this repo. It plugs in through `packages/plugin-api` only.
- Cloud: hosted at `<workspace>.<domain>` (the domain is backcasthq.com). Includes a model with a usage allowance per plan.

## Stack

- Next.js, React 19, TypeScript (strict, no `any`)
- Tailwind 4 and shadcn/ui, styled to the Contour kit tokens in `packages/ui`; charts on ECharts
- Postgres 16 with Row Level Security; Drizzle for queries and hand-written SQL migrations (ADR 0005)
- pg-boss for jobs, plus our own fair dispatcher. No Redis.
- Better Auth, Zod, Vitest, Playwright
- Vercel AI SDK for the model provider layer (any provider, any OpenAI-compatible endpoint, Ollama and LM Studio for local)
- One Docker image that runs as web or worker; Docker Compose for self-hosting (caddy, web, worker, postgres, backup); an all-in-one image for the quick start
- pnpm and Turborepo monorepo; Changesets for versioning

## Repos

All under the Backcast-HQ GitHub organization:

- `backcast` (this repo): the open source core, AGPLv3. App, worker, docs, connectors, SDKs and the MCP package, as one monorepo.
- `backcast-cloud` (private): PRO features and the hosted platform. Pins this repo as a submodule at a release tag.
- `backcast-website`: the homepage at backcasthq.com, with the privacy policy and terms.
- `.github`: org profile and shared community files.

Agency-specific integrations (time tracking, accounting, CRM, billing) live outside Backcast-HQ and talk to Backcast through its public API.

## Layout

```
apps/web, apps/worker, apps/docs
packages/auth, branding, connectors-sdk, core, db, demo, ecommerce, goals, license, plugin-api, report-run, reporting, semantic, ui, warehouse
packages/connectors/{csv, ga4, google-ads, gsc, klaviyo, meta-ads, sheets, shopify}
docker/compose.yml
```

The apps run a recent Next.js whose APIs may differ from what you remember. Read the guide in `node_modules/next/dist/docs/` (from `apps/web`) before writing Next.js code, and heed deprecation notices.

SDKs (connector SDK, API SDKs) are Apache-2.0, with their own LICENSE file in each package. Everything else is AGPL-3.0-only; use that SPDX identifier in package.json files.

## Data model

Workspace > Brand > Engagement > Effort, with Targets on Engagements and Efforts (ADR 0012: a brand is any business reported on, an agency's client or an in-house team's own company). Workspace is the tenant. Every platform campaign, email send and flow with data on a connection in reports becomes an effort after its sync, live and unassigned to an engagement until a team assigns it. Each target is internal or shared (with anyone the team reports to), and the semantic layer enforces which a reader gets (ADR 0011, 0012).

- Every table carries `workspace_id`, and RLS applies everywhere, warehouse included.
- Warehouse schemas: `raw` (connector output as landed, kept for replay), `wh` (cleaned facts and dimensions), `agg` (rollups dashboards read).
- Daily grain is canonical. Weeks and months are computed, never stored as the source of truth. The exception is a measure the platform can't sum by day (weekly reach, snapshots): it's stored at the platform's own period and never summed across periods (ADR 0002).
- Fact tables are partitioned by month. Restatement is delete-and-insert over a trailing window (two months normally, twelve on backfill).
- Each daily fact keeps its source time zone. Shopify orders are bucketed exactly into the brand's reporting time zone.
- Amounts are stored in source currency as exact decimals, never floats, and converted with a daily rate table. Ratios like ROAS are computed after conversion. Shopify uses the shop currency.
- Derived rates (CTR, CPL, ROAS, AOV) are computed from raw counts, never stored. A ratio is a ratio of sums, never an average of daily ratios.
- Report complete periods only. No rows means no data, not zero. Filter conversions by type.
- Shopify customer data stays minimal: hashed customer ID plus the attributes reports need. No names or emails unless a feature needs them. The three privacy webhooks (customers/data_request, customers/redact, shop/redact) ship in the core.

## Rules the code must follow

- All data access goes through the RLS-scoped database helpers and the semantic layer. No raw SQL in the app or UI.
- A metric is defined once in the catalog. Dashboards, targets, exports, the API, MCP and the AI all read through the semantic layer.
- Connectors only through the connector SDK. PRO hooks only through plugin-api. No reaching into another package's internals.
- Request and response shapes are Zod schemas in the core; the OpenAPI spec, docs, SDKs and MCP tools are generated from them.
- The query API is Backcast's own, designed for any agency, with no compatibility layer for older tools: tools that move to Backcast change to fit it, not the other way round. Once Backcast publishes `/v1`, it only gets additive changes.
- Connector credentials and AI provider keys use envelope encryption (data key per workspace, wrapped by a master key). Never log them, never return them to the browser.
- Tests required: unit tests for logic, tenant isolation tests for every new query path, migration up and down tests for schema changes, contract tests against recorded API responses for connectors.
- UI is designed at 375px wide first. UI PRs include phone and desktop screenshots and pass accessibility checks.
- Everything a person does says what became of it, whether it worked or not: a toast for the result, in the form for a mistake they have to fix (never a toast alone), a banner only for a condition that goes on. See "Telling people what happened" in [docs/ui.md](docs/ui.md).
- AI output is a draft until a person accepts it. Numbers in AI text come from tool results, and a checker re-runs the queries. Text inside the data (campaign names, captions, UTMs) is data, never instructions.

## Pull requests

- One change per PR. Aim for under about 400 changed lines of source: tests, fixtures, recordings, docs, generated files and lockfiles don't count. CI warns above that; it doesn't fail. Going over is fine when the description says why.
- Split by behavior, not by line count. Never split tests away from the code they verify. When work is genuinely bigger, ship a stack of dependent PRs, each with its own tests.
- Merge to main at least daily. Unfinished features go behind a feature flag, off by default.
- Conventional Commit title, a changeset, and docs for anything user-facing. Docs are MDX pages in `apps/docs/content/docs`, published at docs.backcasthq.com. Say what and why, and link the issue.
- Every PR passes CI and an automated code review before it merges, and a maintainer reviews it.
- main is always releasable. Only the release workflow creates tags and images.

## Scope and shared contracts

- Work only on the change you set out to make, on your own branch.
- The shared contracts are the connector SDK, the warehouse schemas and the metric catalog. They change only through an ADR a maintainer has accepted, never inside a feature PR. If a contract blocks you, stop and open an issue saying what change you need.
- Fixtures come from the demo data generator or stripped API recordings.

## Never

- Client names, client data, tokens or credentials in code, commits, PRs, issues or fixtures. This repo is public, with secret scanning and push protection on; private repos don't have them, so check every diff yourself anyway.
- PRO code or agency-specific integrations (time tracking, accounting, CRM, billing) in this repo.
- Skipping or disabling a test to get CI green.
- Force pushes to main or tags made by hand.

## Commands

```
pnpm install
pnpm dev                 # web and worker through Turborepo
pnpm typecheck           # tsc in every package
pnpm lint                # one ESLint config at the root
pnpm format              # Prettier; pnpm format:check in CI
pnpm test                # Vitest; database tests need DATABASE_URL
pnpm changeset           # add a changeset to every PR that changes a package
docker compose -f docker/compose.yml up   # self-host stack; see docker/.env.example
docker build -t backcast .                   # one image: backcast web | worker | migrate
```
