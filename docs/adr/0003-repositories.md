# 0003. Public core, private cloud

- Status: Accepted
- Date: 2026-12-07

## Context

Backcast is open source under AGPLv3, with PRO features and a hosted Cloud that pay for it. The open
core must be useful on its own (no client limit, self-hosted connectors, dashboards, the API, MCP
and the assistant on the user's own model), and PRO code must never leak into it. Several agents
work in parallel, so the boundary has to be mechanical, not a matter of care.

## Decision

1. Four repositories under the Backcast-HQ organization:
   - `backcast`: the open core, one pnpm and Turborepo monorepo. AGPL-3.0-only, except SDK packages
     (connector SDK and API SDKs), which are Apache-2.0 with their own LICENSE file so third
     parties can build connectors and clients without AGPL obligations.
   - `backcast-cloud`: private. PRO features and the hosted platform. It includes `backcast` as a git
     submodule pinned to a release tag, never to a branch.
   - `website`: homepage, privacy policy and terms.
   - `.github`: organization profile and shared community files.
2. PRO code reaches the core only through `packages/plugin-api`: typed extension points (routes,
   navigation, report renderers, role checks, branding) that the core calls and the cloud
   implements. The core runs with no plugins registered. Nothing in `backcast` imports from
   `backcast-cloud`.
3. Releases: Changesets keeps one version for all `@backcast/*` packages. Only the release workflow
   creates `v*` tags and images: a tag ruleset lets only the "Backcast HQ Release" GitHub App
   create, move or delete them, and the app's key is a secret in a `release` environment that only
   `main` can deploy to. GitHub Actions itself can't be a ruleset bypass. The cloud moves to a new core version by bumping its submodule to
   the new tag in a normal PR.
4. Agency-specific integrations (time tracking, accounting, CRM, billing) live in the agency's own
   organization and talk to Backcast through its public API, never through code in either Backcast
   repository.

## Consequences

- The cloud always runs a released, tagged core, so a hosted bug can be reproduced from a public
  tag.
- A PRO feature that needs a new hook needs a `plugin-api` PR in the core first. That is slower,
  but it keeps the boundary visible and reviewable.
- Core fixes reach the cloud only after a release. Hotfixes mean cutting a patch release, which
  the release workflow makes cheap.
- The core must not ship features that only make sense with PRO installed. Every core screen has
  to work without plugins.

## Open questions

These are follow-ups outside the decision; answering one tunes a setting or adds to the design
without changing what was decided.

- Whether the public API SDKs live in `backcast` (generated from the Zod schemas) or get their own
  repo once published. This ADR assumes `backcast`.
