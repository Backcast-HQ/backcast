# Contributing to Backcast

Thanks for helping. Backcast is early, so the codebase and these notes will change often.

## Before you start

- For anything bigger than a small fix, open an issue first so we can agree on the approach.
- Security problems go through [private reporting](SECURITY.md), never a public issue.
- Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).

## Set up

Needs Node 22 or later and pnpm 10 (`corepack enable` picks up the pinned version).

```sh
pnpm install
pnpm dev
```

Database tests run when `DATABASE_URL` points at a Postgres 16 database.

## Rules the code follows

[AGENTS.md](AGENTS.md) holds the rules every change follows, for people and AI agents alike. Most
coding agents (Claude Code, Codex, Cursor, Copilot, Gemini CLI and others) read it on their own;
`CLAUDE.md` just imports it. Use whatever tools and workflow you like, as long as the change follows
those rules. The short version:

- All data access goes through the RLS-scoped database helpers and the semantic layer. No raw SQL
  in the app or UI.
- A metric is defined once, in the metric catalog.
- Connectors are built only on `packages/connectors-sdk`.
- TypeScript is strict. No `any`.
- Never commit client data, tokens or credentials, including in test fixtures. Fixtures come from
  the demo data generator or stripped API recordings.

## Pull requests

- One change per PR. Aim for under about 400 changed lines of source; tests, fixtures, docs,
  generated files and lockfiles don't count. Going over is fine if the description says why.
- Split by behaviour, not by line count, and keep tests in the same PR as the code they verify.
- The title is a [Conventional Commit](https://www.conventionalcommits.org/) header, such as
  `feat(shopify): sync refunds`.
- Add tests: unit tests for logic, tenant isolation tests for every new query path, migration up
  and down tests for schema changes, contract tests for connectors.
- UI changes are designed at 375px wide first, include phone and desktop screenshots, and pass
  accessibility checks.
- Run `pnpm lint && pnpm typecheck && pnpm test` before pushing. CI runs the same checks.

## License

The core is AGPL-3.0-only. SDK packages are Apache-2.0 and carry their own LICENSE file. By
contributing you agree your contribution is licensed the same way as the package it changes.
