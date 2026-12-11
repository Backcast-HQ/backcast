# Changesets

Every PR that changes a package adds a changeset: run `pnpm changeset`, pick the bump, and write
one line a user would understand. All `@backcast/*` packages share one version, so the bump is for
Backcast as a whole.

On merge to main, the release workflow keeps a "Version Packages" PR up to date. Merging that PR
tags `v<version>` and creates the GitHub release. Only the workflow creates tags.

If a release's own run never runs (GitHub cancels a run that's still waiting when a newer push
queues behind it), the next push to main makes it: every run first tags each version that has no
tag yet, at the commit that set it, with its CHANGELOG section. Versions older than the oldest tag
are left alone. To see what the next run would release, run `node scripts/release.mjs --dry-run`;
CI runs it on every pull request.

A change that asks self-hosters to do something when they upgrade says so in a paragraph starting
`Upgrade:` (or `Upgrade: none`). The Version Packages PR adds those to the docs' upgrade notes and
the release's notes: see "Upgrade notes" in CONTRIBUTING.md.

A change that fixes a security issue says so in a paragraph starting `Security:`. The release that
carries it opens its notes with a security marker, which self-hosted installs check for: see
"Security releases" in CONTRIBUTING.md.
