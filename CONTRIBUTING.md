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
- Split by behavior, not by line count, and keep tests in the same PR as the code they verify.
- The title is a [Conventional Commit](https://www.conventionalcommits.org/) header, such as
  `feat(shopify): sync refunds`.
- Add tests: unit tests for logic, tenant isolation tests for every new query path, migration up
  and down tests for schema changes, contract tests for connectors.
- UI changes are designed at 375px wide first, include phone and desktop screenshots, and pass
  accessibility checks.
- Write in US English ("organize", "color", "behavior"). `pnpm lint` runs
  `scripts/us-english.mjs`, which fails on British spellings. A platform's own word, such as
  GitHub's `cancelled` conclusion, is allowed on a line marked `us-english-ignore`.
- Run `pnpm lint && pnpm typecheck && pnpm test` before pushing. CI runs the same checks.

### Pull request labels

A workflow labels each pull request by what it touches, so a reviewer can see at a glance what
needs a closer look. It only adds labels; a maintainer removes one that doesn't fit.

- `contract`: it changes a shared contract, the connector SDK, the warehouse schemas or the metric
  catalog. The warehouse schemas are the `raw`, `wh` and `agg` table definitions, `packages/warehouse`
  other than a connector's own mapping, and any migration that touches those schemas. These need the
  maintainer.
- `infra`: it changes AGENTS.md, CLAUDE.md, CONTRIBUTING.md or anything under `.github/`.
- `migration`: it adds or changes a database migration.
- `security`: one of its changesets has a `Security:` paragraph (see
  [Security releases](#security-releases)).

The path rules are in `.github/labeler.yml`; `scripts/pr-labels.mjs` adds `security`, and
`contract` for a migration that touches a warehouse schema, by reading the pull request's diff
from the GitHub API. The Labels workflow runs after each push to a pull request (triggered by the
Pull request workflow, through `workflow_run`), as main has it, and never runs the pull request's
code. Labels appear a minute or so after a push; on a first-time contributor's pull request, once
a maintainer approves its workflows.
`.github/CODEOWNERS` names the maintainer for the contract and infra paths.

## The roadmap

The [roadmap](https://docs.backcasthq.com/roadmap) is built from GitHub issues, so it can't fall
behind them. `scripts/roadmap.mjs` reads every open issue labeled `roadmap`, roadmap issues
closed as done, and the last three releases, and writes the docs' Roadmap page and the
[roadmap feed](https://docs.backcasthq.com/develop/roadmap-feed) the website reads. The Roadmap
workflow runs it nightly and when a roadmap issue is labeled, unlabeled, closed or reopened,
and opens or updates one bot PR, `chore: update the roadmap`, with any change. Don't edit those
two files by hand.

- **Labels.** `roadmap` puts an issue on the roadmap. `stage: now`, `stage: next` or
  `stage: later` says when (an issue with none shows under Later). `area: connectors`, `reports`,
  `ai`, `data`, `api`, `ui` or `self-hosting` says where it's listed. `edition: pro` marks it
  Cloud / PRO; anything without it is in the open source core.
- **Who sets them.** A maintainer adds `roadmap` and sets the stage, area and edition. To suggest an
  item, open an issue saying what you need and why.
- **Voting.** A 👍 on the issue is a vote, and the count shows on the page. Within a stage and area,
  items are listed by votes. Votes inform the order; they don't set it.
- **Writing one.** Start the issue with a one to three sentence summary of what it does for a
  person: the page shows that first paragraph. No dates or promises.
- **Shipping.** Close the issue as completed when the work ships. It moves to Recently shipped,
  next to the last three releases' headline changes.

The bot PR needs no changeset: CI skips that check for a PR from the `bot/roadmap` branch of this
repository opened by a bot (and from `bot/docs-screenshots`, the Docs screenshots workflow's).

### Maintainer setup

A PR opened with the workflow's own `GITHUB_TOKEN` gets no CI run, so the workflow opens it with
a GitHub App of its own, kept apart from the release app:

1. Create a GitHub App owned by the organization, with no webhook. Give it only **Contents: read and
   write** and **Pull requests: read and write**, and install it on this repository only.
2. In the repository's settings, create an environment named `roadmap`. Under deployment branches,
   allow only `main`, since the workflow only runs on main.
3. Add two environment secrets: `ROADMAP_APP_ID` (the app's ID) and `ROADMAP_APP_PRIVATE_KEY` (a
   private key generated for the app).

The Docs screenshots workflow (`.github/workflows/docs-screenshots.yml`) opens its "docs: refresh
screenshots" PR from the `bot/docs-screenshots` branch with the same app and environment, so it
needs no setup of its own. Like the roadmap PR, a maintainer reviews and merges it.

Without those secrets the workflows fall back to `GITHUB_TOKEN`. That fallback also needs
**Allow GitHub Actions to create and approve pull requests** turned on under the repository's
Actions settings. The run then prints a note that CI won't start on the PR until it's closed and
reopened.

## Upgrade notes

Self-hosters read the [upgrade notes](https://docs.backcasthq.com/get-started/upgrade-notes)
before they upgrade, and those notes come from changesets. When your change means someone running
Backcast must do something when they upgrade to the release that carries it, such as set a new
required variable, grant a permission, or upgrade several databases together, say so in your
changeset in its own paragraph starting `Upgrade:`:

```md
---
"@backcast/db": minor
---

Connections can be archived (migration 0042).

Upgrade: none
```

```md
Upgrade: set `BACKCAST_EXAMPLE_URL` on the worker before you start the new version, or it
refuses to start.
```

Write it for the person upgrading: what to do and when. The changeset must name a package, even
for a change only under `docker/` (use `"@backcast/web"`): one that names none reaches no
changelog, and CI warns. Put code and placeholders in backticks,
since the paragraph lands in an MDX page. `Upgrade: none` (or `Upgrade: none.` followed by why) says you checked and nothing is
needed.

- **On pull requests**, CI warns (never fails) when a change touches `docker/` or the Dockerfile,
  database role setup, a migration that changes roles or database grants, or reads a new
  environment variable, and no changeset in it has an `Upgrade:` paragraph. Add one, or
  `Upgrade: none`.
- **In the Version Packages PR**, `pnpm version-packages` adds the new version's section to the
  upgrade notes page with every `Upgrade:` paragraph from that version's changelogs, or "No
  action needed". The workflow rebuilds that PR on every push to main, so an edit made in it is
  lost if anything merges first: edit the wording just before merging it, or afterwards on main.
  Its description lists each changeset once, with the packages it touches
  (`scripts/release-pr-notes.mjs`), since every package is versioned together.
- **On release**, the same paragraphs head the GitHub release's notes, whichever package's
  changelog they're in.

### Security releases

When your change fixes a security issue, mark it in your changeset with its own paragraph
starting `Security:`, which says in a line what's fixed:

```md
---
"@backcast/web": patch
---

Share links check their expiry on every request.

Security: fixes a share link that kept working after it expired.
```

A changeset is public as soon as its pull request is, so keep the line to what a self-hoster needs
to know, never how to exploit it, and report anything not yet fixed privately first (see
[SECURITY.md](SECURITY.md)). Like an `Upgrade:` paragraph, it must name a package, and code and
placeholders go in backticks, since the line lands in an MDX page.

Any `Security:` paragraph makes the release that carries it a security release:

- its GitHub release notes open with the line `<!-- backcast:security-release -->` and a
  "Security release" callout listing the fixes;
- its section in the upgrade notes says so, above what it asks;
- installs with the update check on find the marker: when they run an older version, owners and
  admins see a warning above every workspace page, and every workspace owner is emailed once if
  email is set up.

Only that exact line, on a line of its own, marks a release, so keep it unchanged. To mark a
release that's already published, edit its notes on GitHub and add the line at the top.

### The upgrade test

`.github/workflows/upgrade.yml` runs on pull requests that touch `packages/db/migrations/`,
`docker/` or the Dockerfile, and on the Version Packages PR. It starts the previous release's
Compose stack and published image with the demo workspace, upgrades it to the PR's image and
Compose file the way the upgrade guide says, and checks the migrate step, `/api/health`, the
worker and an API read of the demo's orders. Run it locally with
`.github/scripts/upgrade-test.sh start v0.9.0`, then `upgrade <your image>` and `down`; set
`UPGRADE_PORT` if port 3000 is taken.

## Releases

Only the Release workflow (`.github/workflows/release.yml`) makes releases. It keeps the Version
Packages PR up to date, and when that PR merges it tags `v<version>` at the merge commit and
creates the GitHub release, which publishes the Docker images.

A release is tagged only once CI passed on the commit it tags: the CI run on the push to main,
not the run on the Version Packages PR. While that CI runs, the release run waits for it. When it
failed or was canceled, the release is held and the Release run goes red, naming the commit and
its CI run. Fix the cause, or re-run CI on that commit if the failure wasn't the code's; when it
passes, a release run starts on its own and makes the release.

No job that holds the release app's token runs code from npm. The job that tags runs only
`scripts/release.mjs`, which uses Node's built-ins, git and gh. `pnpm version-packages` runs in a
job with a read-only token, and a separate job checks its changes (versions, CHANGELOG files, the
upgrade notes page, removed changesets, nothing else) and commits them to the Version Packages
PR. The image workflow publishes only tags on main, and attests each image's build provenance.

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
the check to recognize you. If you contribute as part of your job, your employer may need to sign
the [Entity CLA](CLA/entity-cla.md): ask a maintainer on your pull request.

Both agreements are final (version 1.0). Anyone who contributed before the check was switched on
will be asked to sign once it is. Members of the
Backcast-HQ organization and bots such as Dependabot don't need to sign: their work is covered
separately. [CLA/README.md](CLA/README.md) explains how the check is set up.
