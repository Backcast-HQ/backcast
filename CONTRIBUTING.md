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

## License and the Contributor License Agreement

The core is AGPL-3.0-only. SDK packages are Apache-2.0 and carry their own LICENSE file. By
contributing you agree your contribution is licensed the same way as the package it changes.

We also ask everyone who contributes code to sign a Contributor License Agreement (CLA), once.

**Why.** Backcast's open source core is paid for by Backcast Cloud, the hosted service, which
combines the core with code that isn't open source. The project can only do that with code it
holds the rights to. The CLA gives the project a license to your contribution that lets it
publish your work under the AGPL in this repository and also include it in Backcast Cloud, or
relicense it later. A sign-off on each commit (a Developer Certificate of Origin) wouldn't be
enough: it says where the code came from, but grants no right to relicense it.

**What it does and doesn't do.** You keep the copyright in your work: the CLA is a license, not a
transfer of ownership. It grants a perpetual, worldwide, royalty-free, irrevocable copyright
license, with the right to sublicense and relicense on any terms, and a patent license for your
contribution. You can still use your own work however you like. The same CLA covers every package
here, the Apache-2.0 SDK packages included.

**How to sign.** When you open a pull request, a check named `CLA signed` comments if any commit
author hasn't signed yet. Read the [Individual CLA](CLA/individual-cla.md), then post a comment on
the pull request with exactly this text:

```
I have read the Backcast CLA and I hereby sign it
```

The check records your GitHub username and the time, then re-runs. If it stays red, push a commit
or comment `recheck`. You only sign once. Your
commits need to be linked to your GitHub account (commit with an email that's on your account) for
the check to recognise you. If you contribute as part of your job, your employer may need to sign
the [Entity CLA](CLA/entity-cla.md): ask a maintainer on your pull request.

Both agreements are drafts awaiting legal review, so the check isn't switched on yet. Once they're
final, a maintainer will ask anyone who contributed in the meantime to sign. Members of the
Backcast-HQ organization and bots such as Dependabot don't need to sign: their work is covered
separately. [CLA/README.md](CLA/README.md) explains how the check is set up.
